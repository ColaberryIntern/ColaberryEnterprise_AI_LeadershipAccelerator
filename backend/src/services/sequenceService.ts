import { Op } from 'sequelize';
import { FollowUpSequence, ScheduledEmail, Lead, Campaign, CampaignLead, StrategyCall, Enrollment, Cohort } from '../models';
import type { SequenceStep } from '../models/FollowUpSequence';
import type { CampaignChannel } from '../models/ScheduledEmail';
import { redactForLogs } from '../utils/piiRedaction';
import { cancelScheduledMessagesWhere } from './scheduling/cancelScheduledMessage';
import { HELD_ROW_WHERE, QUEUED_OR_HELD_WHERE } from './scheduling/killSwitchHeld';

/* ------------------------------------------------------------------ */
/*  Sequence Step Timing Validation                                    */
/* ------------------------------------------------------------------ */

export interface StepValidationResult {
  valid: boolean;
  warnings: string[];
  errors: string[];
  corrected?: SequenceStep[];
}

/**
 * Validate sequence step timing to prevent aggressive or broken cadences.
 *
 * Rules enforced:
 * - delay_days must be non-negative
 * - delay_days must be monotonically non-decreasing
 * - No duplicate delay_days for same-channel-category steps
 *   (email+sms on same day is allowed; email+email or voice+voice is not)
 * - Minimum 2-day gap between consecutive steps (except email+sms pairs)
 * - Voice steps must be at least 2 days from adjacent steps
 * - Max 12 steps per sequence
 * - Max 45 days total duration
 *
 * Campaigns that use minutes_before_call (e.g., Strategy Call Readiness)
 * are excluded from spacing rules when all steps share delay_days=0.
 */
export function validateSequenceSteps(steps: SequenceStep[]): StepValidationResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!Array.isArray(steps) || steps.length === 0) {
    return { valid: false, errors: ['Sequence must have at least one step'], warnings };
  }

  if (steps.length > 12) {
    errors.push(`Sequence has ${steps.length} steps (max 12)`);
  }

  // Detect minutes_before_call campaigns (all steps at delay_days=0)
  const allZeroDelay = steps.every(s => (s.delay_days || 0) === 0);
  const usesMinutesBefore = allZeroDelay && steps.some(s => s.minutes_before_call != null);
  if (usesMinutesBefore) {
    // These campaigns use minutes_before_call for actual timing — skip spacing checks
    return { valid: errors.length === 0, warnings: ['Uses minutes_before_call timing — spacing rules skipped'], errors };
  }

  // Detect days_before_cohort_start campaigns (all steps at delay_days=0)
  const usesDaysBeforeCohort = allZeroDelay && steps.some(s => s.days_before_cohort_start != null);
  if (usesDaysBeforeCohort) {
    // These campaigns use days_before_cohort_start for actual timing — skip spacing checks
    return { valid: errors.length === 0, warnings: ['Uses days_before_cohort_start timing — spacing rules skipped'], errors };
  }

  // Check each step
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const delay = step.delay_days ?? 0;

    if (delay < 0) {
      errors.push(`Step ${i + 1}: delay_days is negative (${delay})`);
    }
  }

  // Sort by delay_days for gap analysis
  const sorted = steps
    .map((s, i) => ({ ...s, originalIndex: i, delay: s.delay_days ?? 0 }))
    .sort((a, b) => a.delay - b.delay);

  // Check max duration
  const maxDelay = sorted[sorted.length - 1]?.delay || 0;
  if (maxDelay > 45) {
    warnings.push(`Campaign duration is ${maxDelay} days (recommended max 45)`);
  }

  // Check monotonicity (original order should have non-decreasing delays)
  for (let i = 1; i < steps.length; i++) {
    const prev = steps[i - 1].delay_days ?? 0;
    const curr = steps[i].delay_days ?? 0;
    if (curr < prev) {
      errors.push(`Step ${i + 1} has delay_days=${curr} which is less than step ${i} delay_days=${prev} — delays must be non-decreasing`);
    }
  }

  // Check for same-day same-channel-category conflicts and spacing
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.delay - prev.delay;

    // Same-day check
    if (gap === 0) {
      const prevCat = prev.channel === 'voice' ? 'voice' : prev.channel;
      const currCat = curr.channel === 'voice' ? 'voice' : curr.channel;
      // email+sms on same day is acceptable
      const isCrossChannel =
        (prevCat === 'email' && currCat === 'sms') ||
        (prevCat === 'sms' && currCat === 'email');

      if (!isCrossChannel) {
        errors.push(
          `Steps at day ${curr.delay}: ${prev.channel} and ${curr.channel} scheduled same day — ` +
          `only email+sms pairs are allowed on the same day`
        );
      }
    }
    // Spacing check (skip for same-day email+sms which we already handled)
    else if (gap < 2) {
      const isCrossChannel =
        (prev.channel !== curr.channel) &&
        prev.channel !== 'voice' && curr.channel !== 'voice';
      if (isCrossChannel) {
        warnings.push(`Steps at day ${prev.delay}→${curr.delay}: only ${gap}-day gap (${prev.channel}→${curr.channel}), recommend 2+ days`);
      } else {
        errors.push(`Steps at day ${prev.delay}→${curr.delay}: only ${gap}-day gap (${prev.channel}→${curr.channel}), minimum 2 days required`);
      }
    }

    // Voice spacing check
    if (curr.channel === 'voice' || prev.channel === 'voice') {
      if (gap > 0 && gap < 2) {
        errors.push(`Voice step at day ${curr.channel === 'voice' ? curr.delay : prev.delay} is only ${gap} day(s) from adjacent step — voice needs 2+ day gap`);
      }
    }
  }

  return { valid: errors.length === 0, warnings, errors };
}

/**
 * Auto-repair step timing by re-spacing delay_days values.
 * Preserves step order and content, only adjusts delay_days.
 *
 * @deprecated Use normalizeSequenceTiming() instead — it assigns deterministic
 * timing from scratch rather than trying to repair AI-provided values.
 */
export function autoRepairStepTiming(steps: SequenceStep[]): SequenceStep[] {
  return normalizeSequenceTiming(steps);
}

/* ------------------------------------------------------------------ */
/*  Deterministic Sequence Timing                                      */
/* ------------------------------------------------------------------ */

/**
 * Assign deterministic delay_days values to sequence steps based purely
 * on step order and channel type. AI-provided delay values are IGNORED.
 *
 * Rules:
 * - Step 1 always starts at day 0
 * - Minimum 2-day gap between consecutive steps
 * - Voice steps require a 3-day gap from the previous step
 * - Each step gets a unique day (one touch per day)
 * - email+sms on the same day is NOT allowed (keeps things simple and predictable)
 *
 * This function is the single source of truth for campaign timing.
 * The AI generates content and channels; this function generates timing.
 */
export function normalizeSequenceTiming(steps: SequenceStep[]): SequenceStep[] {
  if (steps.length === 0) return steps;

  // Detect minutes_before_call campaigns (e.g., Strategy Call Readiness)
  // These use a different timing model — preserve their delay_days=0 pattern.
  const allZeroDelay = steps.every(s => (s.delay_days || 0) === 0);
  const usesMinutesBefore = allZeroDelay && steps.some(s => s.minutes_before_call != null);
  if (usesMinutesBefore) {
    return steps.map(s => ({ ...s }));
  }

  // Detect days_before_cohort_start campaigns — preserve their delay_days=0 pattern.
  const usesDaysBeforeCohort = allZeroDelay && steps.some(s => s.days_before_cohort_start != null);
  if (usesDaysBeforeCohort) {
    return steps.map(s => ({ ...s }));
  }

  const result = steps.map(s => ({ ...s }));
  result[0].delay_days = 0;

  for (let i = 1; i < result.length; i++) {
    const prevChannel = result[i - 1].channel || 'email';
    const currChannel = result[i].channel || 'email';
    const prevDelay = result[i - 1].delay_days ?? 0;

    // Voice steps (either current or previous) need a 3-day gap
    const gap = (currChannel === 'voice' || prevChannel === 'voice') ? 3 : 2;

    result[i].delay_days = prevDelay + gap;
  }

  return result;
}

interface CreateSequenceParams {
  name: string;
  description?: string;
  steps: SequenceStep[];
}

export async function createSequence(params: CreateSequenceParams) {
  // Normalize steps: ensure channel defaults to 'email'
  const normalizedSteps = params.steps.map((s) => ({
    ...s,
    channel: s.channel || 'email' as CampaignChannel,
    max_attempts: s.max_attempts || (s.channel === 'voice' ? 2 : 1),
    fallback_channel: s.fallback_channel || null,
  }));

  // Validate step timing (log warnings but don't block — callers may auto-repair)
  const validation = validateSequenceSteps(normalizedSteps);
  if (validation.warnings.length > 0) {
    console.log(`[Sequence] Timing warnings for "${params.name}":`, validation.warnings);
  }
  if (!validation.valid) {
    console.warn(`[Sequence] Timing errors for "${params.name}":`, validation.errors);
  }

  return FollowUpSequence.create({
    name: params.name,
    description: params.description || '',
    steps: normalizedSteps,
    is_active: true,
  } as any);
}

export async function listSequences() {
  return FollowUpSequence.findAll({
    order: [['created_at', 'DESC']],
  });
}

export async function getSequenceById(id: string) {
  return FollowUpSequence.findByPk(id);
}

export async function updateSequence(id: string, updates: Record<string, any>) {
  const seq = await FollowUpSequence.findByPk(id);
  if (!seq) return null;

  const allowedFields = ['name', 'description', 'steps', 'is_active'];
  const filtered: Record<string, any> = {};
  for (const key of allowedFields) {
    if (updates[key] !== undefined) {
      filtered[key] = updates[key];
    }
  }
  filtered.updated_at = new Date();

  // Validate step timing when steps are being updated
  if (filtered.steps && Array.isArray(filtered.steps)) {
    const validation = validateSequenceSteps(filtered.steps);
    if (validation.warnings.length > 0) {
      console.log(`[Sequence] Timing warnings for update on ${id}:`, validation.warnings);
    }
    if (!validation.valid) {
      console.warn(`[Sequence] Timing errors for update on ${id}:`, validation.errors);
    }
  }

  await seq.update(filtered);
  return seq;
}

export async function deleteSequence(id: string) {
  const seq = await FollowUpSequence.findByPk(id);
  if (!seq) return false;

  await cancelScheduledMessagesWhere({ sequence_id: id }, 'sequence_deleted', { statuses: ['pending'] });

  await seq.destroy();
  return true;
}

// ── Campaign cache for ramp gate (avoids per-lead DB lookups in batch enrollment) ──
const campaignCache = new Map<string, { data: any; ts: number }>();
const CAMPAIGN_CACHE_TTL = 10_000; // 10 seconds

async function getCachedCampaign(campaignId: string) {
  const cached = campaignCache.get(campaignId);
  if (cached && Date.now() - cached.ts < CAMPAIGN_CACHE_TTL) return cached.data;
  const campaign = await Campaign.findByPk(campaignId);
  if (campaign) campaignCache.set(campaignId, { data: campaign, ts: Date.now() });
  return campaign;
}

export async function enrollLeadInSequence(leadId: number, sequenceId: string, campaignId?: string, force?: boolean) {
  const lead = await Lead.findByPk(leadId);
  if (!lead) throw new Error('Lead not found');

  // Guard: prevent test leads from being enrolled in production campaigns
  if (lead.source === 'campaign_test') {
    throw new Error('Cannot enroll test leads in production campaigns');
  }

  const sequence = await FollowUpSequence.findByPk(sequenceId);
  if (!sequence || !sequence.is_active) throw new Error('Sequence not found or inactive');

  // OH1w: an audience-tagged follow-up is booked by its event (openHouseFollowup.ts), person by
  // person. Enrolling into it would send every step to everyone. Fail closed: schedule nothing.
  if (isAudienceTaggedSequence(sequence.steps)) {
    console.log(`[Sequence] Sequence ${sequenceId} is audience-tagged (an event follow-up); booked by its event, not by enrollment. Scheduling nothing for lead ${leadId}.`);
    return [];
  }

  // Idempotency guard: skip if lead already has active scheduled actions for this sequence.
  // This prevents duplicate ScheduledEmail creation when enrollment is called multiple times
  // (e.g., by cron jobs, agents, or concurrent requests).
  // Use force=true for intentional re-enrollment (e.g., lifecycle re-entry after re-engagement).
  if (!force) {
    // A row held by the kill switch counts as active (stop-guard R2, trace 2.8).
    const existingActive = await ScheduledEmail.count({
      where: {
        lead_id: leadId,
        sequence_id: sequenceId,
        ...QUEUED_OR_HELD_WHERE,
      },
    });
    if (existingActive > 0) {
      console.log(`[Sequence] Lead ${leadId} already has ${existingActive} pending actions for sequence ${sequenceId}, skipping re-enrollment`);
      // Still ensure CampaignLead exists
      if (campaignId) {
        try {
          await CampaignLead.findOrCreate({
            where: { campaign_id: campaignId, lead_id: leadId },
            defaults: {
              campaign_id: campaignId,
              lead_id: leadId,
              status: 'active',
              total_steps: sequence.steps.length,
            } as any,
          });
        } catch { /* non-blocking */ }
      }
      return [];
    }
  }

  // ── Ramp gate: autonomous campaigns must respect phase enrollment limits ──
  // This is the centralized guard — all enrollment pathways flow through here.
  // force=true bypasses (used by queue rebuild which pre-filters to active leads).
  if (campaignId && !force) {
    const campaign = await getCachedCampaign(campaignId);
    if (campaign) {
      const mode = (campaign as any).campaign_mode;
      const ramp = (campaign as any).ramp_state;
      if (mode === 'autonomous' && ramp && ramp.status !== 'complete') {
        const phase = ramp.current_phase || 1;
        const phaseSize = ramp.phase_sizes?.[phase - 1] ?? -1;
        if (phaseSize !== -1) {
          const activeCount = await CampaignLead.count({
            where: { campaign_id: campaignId, status: 'active' },
          });
          if (activeCount >= phaseSize) {
            // Phase is full — queue lead as 'enrolled' for a future phase
            try {
              await CampaignLead.findOrCreate({
                where: { campaign_id: campaignId, lead_id: leadId },
                defaults: {
                  campaign_id: campaignId,
                  lead_id: leadId,
                  status: 'enrolled',
                  total_steps: sequence.steps.length,
                } as any,
              });
            } catch { /* non-blocking */ }
            console.log(`[Sequence] Ramp gate: phase ${phase} full (${activeCount}/${phaseSize}), holding lead ${leadId} as enrolled`);
            return [];
          }
        }
      }
    }
  }

  // Cancel any existing pending actions for this lead from THIS sequence only
  // (preserves actions from other campaigns the lead may be enrolled in)
  await cancelScheduledMessagesWhere(
    { lead_id: leadId, sequence_id: sequenceId },
    'sequence_reenrolled',
    { statuses: ['pending'] },
  );
  // Stop guard R2 (trace 2.8): a deliberate (re-)enrollment, forced or not, REPLACES a row held
  // by the kill switch rather than sitting next to it, so a restore cannot send a duplicate.
  // It cancels, never sends. A row a person paused (campaign_paused) is left alone, as before.
  await cancelScheduledMessagesWhere(
    { lead_id: leadId, sequence_id: sequenceId, ...HELD_ROW_WHERE },
    'sequence_reenrolled',
    { statuses: ['paused'] },
  );

  const now = new Date();
  const scheduledActions = [];

  // Detect T-minus campaign (appointment-relative scheduling)
  const allZeroDelay = sequence.steps.every((s: SequenceStep) => (s.delay_days || 0) === 0);
  const isTMinus = allZeroDelay && sequence.steps.some((s: SequenceStep) => s.minutes_before_call != null);

  let appointmentTime: Date | null = null;
  if (isTMinus) {
    const strategyCall = await StrategyCall.findOne({
      where: { lead_id: leadId },
      order: [['scheduled_at', 'DESC']],
    });
    if (!strategyCall) {
      throw new Error('Cannot enroll in T-minus campaign: no appointment found for this lead');
    }
    appointmentTime = (strategyCall as any).scheduled_at;
    console.log(`[Sequence] T-minus campaign detected — scheduling relative to appointment at ${appointmentTime}`);
  }

  // Detect cohort T-minus campaign (cohort_start_date-relative scheduling)
  const isCohortTMinus = allZeroDelay && sequence.steps.some((s: SequenceStep) => s.days_before_cohort_start != null);

  let cohortStartDate: Date | null = null;
  if (isCohortTMinus) {
    const enrollment = await Enrollment.findOne({
      where: { email: lead.email },
      include: [{ model: Cohort, as: 'cohort' }],
      order: [['created_at', 'DESC']],
    });
    if (!enrollment || !(enrollment as any).cohort?.start_date) {
      console.warn(`[Sequence] Cohort T-minus: no unpaid enrollment with cohort found for lead ${leadId} (${redactForLogs(lead.email)})`);
      // Fall through to delay_days=0 scheduling (all immediate) — degraded but non-breaking
    } else {
      const cohort = (enrollment as any).cohort;
      cohortStartDate = new Date(cohort.start_date + 'T00:00:00');
      console.log(`[Sequence] Cohort T-minus detected — scheduling relative to cohort start ${cohort.start_date} (${cohort.name})`);
    }
  }

  // OH1: Open House countdown (event-relative scheduling). Every step is timed back
  // from the start of the Open House this lead registered for. FAIL CLOSED: with no
  // upcoming Open House for the lead, NOTHING is scheduled. Unlike the cohort mode
  // above, it never degrades to "all steps now".
  const isEventTMinus = allZeroDelay && sequence.steps.some((s: SequenceStep) => s.minutes_before_event != null);
  let openHouseEvent: import('./openHouseCountdown').OpenHouseEventForLead | null = null;
  if (isEventTMinus) {
    const { findNextOpenHouseForEmail } = await import('./openHouseCountdown');
    openHouseEvent = await findNextOpenHouseForEmail(lead.email, now);
    if (!openHouseEvent) {
      console.log(`[Sequence] Event countdown: no upcoming Open House for lead ${leadId}, scheduling nothing`);
      return [];
    }
  }

  // Event-driven sequencing: for regular campaigns, only schedule Step 0 at enrollment.
  // Subsequent steps are scheduled after each step is sent (see scheduleNextStep).
  // T-minus campaigns (appointment/cohort/event-relative) still pre-schedule all steps.
  const isEventDriven = !isTMinus && !isCohortTMinus && !isEventTMinus;

  for (let i = 0; i < sequence.steps.length; i++) {
    // Event-driven: only create Step 0 at enrollment; later steps are created by scheduleNextStep()
    if (isEventDriven && i > 0) continue;

    const step = sequence.steps[i];
    const channel: CampaignChannel = step.channel || 'email';

    let scheduledFor: Date;
    if (isEventTMinus) {
      if (!openHouseEvent || step.minutes_before_event == null) continue;
      // A countdown call or text goes only to someone with a phone and express consent
      // for that channel (TCPA). Everyone else gets the emails only.
      if (channel === 'voice' || channel === 'sms') {
        const { mayContactByPhone } = await import('./openHouseCountdown');
        if (!(await mayContactByPhone(channel, leadId, lead.phone))) {
          console.log(`[Sequence] Event countdown: no ${channel} consent or phone for lead ${leadId}, skipping step ${i + 1}`);
          continue;
        }
      }
      const { eventStepTime } = await import('./openHouseCountdown');
      const at = eventStepTime(openHouseEvent.starts_at, step.minutes_before_event, now);
      if (!at) {
        console.log(`[Sequence] Skipping step ${i + 1}: T-${step.minutes_before_event}min before the Open House is already past`);
        continue;
      }
      scheduledFor = at;
    } else if (isTMinus && appointmentTime && step.minutes_before_call != null) {
      scheduledFor = new Date(appointmentTime.getTime() - step.minutes_before_call * 60 * 1000);
      if (scheduledFor.getTime() < now.getTime()) {
        console.log(`[Sequence] Skipping step ${i + 1} — T-${step.minutes_before_call}min is already past`);
        continue;
      }
    } else if (isCohortTMinus && cohortStartDate && step.days_before_cohort_start != null) {
      // Cohort T-minus: schedule relative to cohort start date
      if (now.getTime() >= cohortStartDate.getTime()) {
        console.log(`[Sequence] Skipping step ${i + 1} — cohort already started (${cohortStartDate.toISOString()})`);
        continue;
      }
      scheduledFor = new Date(cohortStartDate.getTime() - step.days_before_cohort_start * 24 * 60 * 60 * 1000);
      if (scheduledFor.getTime() < now.getTime()) {
        console.log(`[Sequence] Skipping step ${i + 1} — T-${step.days_before_cohort_start}d is already past`);
        continue;
      }
    } else {
      // Step 0 always has delay_days=0, so this schedules immediately
      scheduledFor = new Date(now.getTime() + step.delay_days * 24 * 60 * 60 * 1000);
    }

    // OH1m: stagger calls. With voice_dial_spacing_seconds set on the campaign, a voice
    // step is stamped at least that far from the campaign's other pending calls.
    if (channel === 'voice' && campaignId) {
      const { applyVoiceDialSpacing } = await import('./voice/voiceDialPolicy');
      scheduledFor = await applyVoiceDialSpacing(campaignId, scheduledFor);
    }

    // Replace template variables in text content (fallback content)
    const replaceVars = (text: string) =>
      text
        .replace(/\{\{name\}\}/g, lead.name)
        .replace(/\{\{company\}\}/g, lead.company || '')
        .replace(/\{\{title\}\}/g, lead.title || '')
        .replace(/\{\{email\}\}/g, lead.email)
        .replace(/\{\{phone\}\}/g, lead.phone || '')
        .replace(/\{\{referred_by\}\}/g, (lead as any).alumni_context?.referred_by_name || '');

    const subject = replaceVars(step.subject || '');
    let body = replaceVars(
      channel === 'sms' && step.sms_template
        ? step.sms_template
        : step.body_template || ''
    );
    // OH1: an event-countdown email always carries a safe, true fallback body with the
    // Join link, so a failed or rejected AI draft never leaves it empty.
    if (isEventTMinus && openHouseEvent && (channel === 'email' || channel === 'sms')) {
      const { fallbackReminderBody, fallbackReminderSms } = await import('./openHouseCountdown');
      const first = (lead.name || '').trim().split(/\s+/)[0] || '';
      const firstName = first && !first.includes('@') ? first : null;
      body = channel === 'sms'
        ? fallbackReminderSms(firstName, openHouseEvent)
        : fallbackReminderBody(firstName, openHouseEvent, step.minutes_before_event ?? 0);
    }

    const action = await ScheduledEmail.create({
      lead_id: leadId,
      sequence_id: sequenceId,
      campaign_id: campaignId || null,
      step_index: i,
      channel,
      subject,
      body,
      to_email: lead.email,
      to_phone: lead.phone || null,
      voice_agent_type: channel === 'voice' ? (step.voice_agent_type || 'interest') : null,
      max_attempts: step.max_attempts || (channel === 'voice' ? 2 : 1),
      attempts_made: 0,
      fallback_channel: step.fallback_channel || null,
      scheduled_for: scheduledFor,
      status: 'pending',
      ai_instructions: step.ai_instructions || null,
      metadata: {
        step_goal: step.step_goal || null,
        ai_tone: step.ai_tone || null,
        ai_context_notes: step.ai_context_notes || null,
        voice_prompt: channel === 'voice' && step.voice_prompt ? step.voice_prompt : null,
        ...(isCohortTMinus && cohortStartDate ? { cohort_start_date: cohortStartDate.toISOString() } : {}),
        ...(isEventTMinus && openHouseEvent ? {
          event_countdown: true,
          event_session_id: openHouseEvent.session_id,
          event_title: openHouseEvent.title,
          event_starts_at: openHouseEvent.starts_at.toISOString(),
          event_when: openHouseEvent.when_label,
          event_join_url: openHouseEvent.join_url,
          minutes_before_event: step.minutes_before_event ?? null,
          brain_piece: step.brain_piece ?? null,
        } : {}),
      },
    } as any);

    scheduledActions.push(action);
  }

  // Create CampaignLead record so campaign UI shows lead count
  if (campaignId) {
    try {
      const [cl, created] = await CampaignLead.findOrCreate({
        where: { campaign_id: campaignId, lead_id: leadId },
        defaults: {
          campaign_id: campaignId,
          lead_id: leadId,
          status: 'active',
          total_steps: sequence.steps.length,
        } as any,
      });
      // OH1w: new steps were just scheduled for someone who had FINISHED this campaign (a second
      // Open House registration), so they are in it again. A 'removed' person stays removed.
      if (!created && scheduledActions.length > 0 && (cl as any).status === 'completed') {
        await cl.update({ status: 'active', completed_at: null } as any);
      }
    } catch (err: any) {
      console.warn('[Sequence] CampaignLead upsert failed (non-blocking):', err.message);
    }
  }

  return scheduledActions;
}

/**
 * Event-driven sequencing: after a step is sent, schedule the next step in the sequence.
 * The delay between steps is computed from the sequence definition (gap between consecutive delay_days).
 * Returns the created ScheduledEmail, or null if the sequence is complete or N/A.
 */
/**
 * True when every step of this sequence is booked at enrollment, timed back from an
 * appointment (minutes_before_call), a cohort start (days_before_cohort_start) or an
 * Open House (minutes_before_event). Such a sequence must NEVER be chained step by step
 * after a send: enrollment already decided which steps exist, when, and (for calls and
 * texts) whether the person consented.
 *
 * OH1s (Nov 19 Open House): the event kind was missing here, so after every countdown
 * email the text step was chained for "now" with no consent check, and the health
 * check's gap repair re-created it each time it was cancelled (2,547 stray rows).
 */
export function isPreScheduledSequence(steps: SequenceStep[] | null | undefined): boolean {
  if (!Array.isArray(steps) || steps.length === 0) return false;
  const allZeroDelay = steps.every((s) => (s.delay_days || 0) === 0);
  if (!allZeroDelay) return false;
  return steps.some((s) => s.minutes_before_call != null || s.days_before_cohort_start != null || s.minutes_before_event != null);
}

/** OH1w: a sequence whose steps are tagged by audience (an event follow-up). See SequenceStep.audience. */
export function isAudienceTaggedSequence(steps: SequenceStep[] | null | undefined): boolean {
  return Array.isArray(steps) && steps.some((s) => s?.audience === 'attended' || s?.audience === 'missed');
}

export async function scheduleNextStep(completedAction: any): Promise<any | null> {
  if (!completedAction.sequence_id) return null;

  const sequence = await FollowUpSequence.findByPk(completedAction.sequence_id);
  if (!sequence || !sequence.steps) return null;

  const nextIndex = (completedAction.step_index ?? 0) + 1;
  if (nextIndex >= sequence.steps.length) return null; // Sequence complete

  // Skip T-minus campaigns — those are pre-scheduled at enrollment
  if (isPreScheduledSequence(sequence.steps)) return null;
  // OH1w: an audience-tagged follow-up books every step a person gets up front; chaining the
  // next step would send the OTHER audience's email (Ali's rebuild: attended got "you missed it").
  if (isAudienceTaggedSequence(sequence.steps)) return null;

  // Idempotency: check if next step already exists (from pre-scheduled enrollment or duplicate call)
  const existing = await ScheduledEmail.count({
    where: {
      lead_id: completedAction.lead_id,
      sequence_id: completedAction.sequence_id,
      step_index: nextIndex,
      status: { [Op.in]: ['pending', 'processing', 'sent'] },
    },
  });
  if (existing > 0) return null;

  const lead = await Lead.findByPk(completedAction.lead_id);
  if (!lead) return null;

  const nextStep = sequence.steps[nextIndex];
  const currentStep = sequence.steps[completedAction.step_index ?? 0];
  const channel: CampaignChannel = nextStep.channel || 'email';

  // Compute gap: difference between consecutive delay_days values
  const gapDays = (nextStep.delay_days || 0) - (currentStep.delay_days || 0);
  let scheduledFor = new Date(Date.now() + Math.max(gapDays, 0) * 24 * 60 * 60 * 1000);
  // OH1m: stagger calls by the campaign's voice_dial_spacing_seconds (see enrollLeadInSequence).
  if (channel === 'voice' && completedAction.campaign_id) {
    const { applyVoiceDialSpacing } = await import('./voice/voiceDialPolicy');
    scheduledFor = await applyVoiceDialSpacing(completedAction.campaign_id, scheduledFor);
  }

  // Replace template variables
  const replaceVars = (text: string) =>
    text
      .replace(/\{\{name\}\}/g, lead.name)
      .replace(/\{\{company\}\}/g, lead.company || '')
      .replace(/\{\{title\}\}/g, lead.title || '')
      .replace(/\{\{email\}\}/g, lead.email)
      .replace(/\{\{phone\}\}/g, lead.phone || '')
      .replace(/\{\{referred_by\}\}/g, (lead as any).alumni_context?.referred_by_name || '');

  const subject = replaceVars(nextStep.subject || '');
  const body = replaceVars(
    channel === 'sms' && nextStep.sms_template
      ? nextStep.sms_template
      : nextStep.body_template || ''
  );

  const action = await ScheduledEmail.create({
    lead_id: completedAction.lead_id,
    sequence_id: completedAction.sequence_id,
    campaign_id: completedAction.campaign_id || null,
    step_index: nextIndex,
    channel,
    subject,
    body,
    to_email: lead.email,
    to_phone: lead.phone || null,
    voice_agent_type: channel === 'voice' ? (nextStep.voice_agent_type || 'interest') : null,
    max_attempts: nextStep.max_attempts || (channel === 'voice' ? 2 : 1),
    attempts_made: 0,
    fallback_channel: nextStep.fallback_channel || null,
    scheduled_for: scheduledFor,
    status: 'pending',
    ai_instructions: nextStep.ai_instructions || null,
    metadata: {
      step_goal: nextStep.step_goal || null,
      ai_tone: nextStep.ai_tone || null,
      ai_context_notes: nextStep.ai_context_notes || null,
      voice_prompt: channel === 'voice' && nextStep.voice_prompt ? nextStep.voice_prompt : null,
    },
  } as any);

  console.log(`[Sequence] Scheduled next step ${nextIndex} (${channel}) for lead ${lead.id} at ${scheduledFor.toISOString()}`);
  return action;
}

export async function cancelSequenceForLead(leadId: number) {
  return cancelScheduledMessagesWhere(
    { lead_id: leadId },
    'sequence_cancelled_for_lead',
    { statuses: ['pending'] },
  );
}

export async function getLeadSequenceStatus(leadId: number) {
  const emails = await ScheduledEmail.findAll({
    where: { lead_id: leadId },
    include: [{ model: FollowUpSequence, as: 'sequence', attributes: ['id', 'name'] }],
    order: [['step_index', 'ASC']],
  });

  return emails;
}
