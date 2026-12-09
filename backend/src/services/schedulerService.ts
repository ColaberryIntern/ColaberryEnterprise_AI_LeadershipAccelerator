import cron from 'node-cron';
import { rewriteLinksWithJourneyToken } from './journeyLinkRewriter';
import { randomUUID } from 'crypto';
import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import nodemailer from 'nodemailer';
import { ScheduledEmail, Lead, Cohort, Campaign, CampaignLead, StrategyCall, Enrollment } from '../models';
import { buildSearchRequest, recordMandrillEngagement, searchSaturated, searchWindowStart } from './mandrillEngagementPoll';
import type { MandrillSearchMessage } from './mandrillEngagementPoll';
import { env } from '../config/env';
import { logActivity } from './activityService';
import { triggerVoiceCall } from './synthflowService';
import { generateMessage, buildConversationHistory } from './aiMessageService';
import { recordActionOutcome } from './interactionService';
import { computeInsights } from './icpInsightService';
import { cancelPrepNudge, enrollInNoShowRecovery } from './strategyPrepService';
import { cancelScheduledMessage } from './scheduling/cancelScheduledMessage';
import { openQueuePass, readStopForQueue, releaseBatchForStop, holdClaimedRow } from './scheduling/killSwitchQueueHold';
import { assertAutomatedSendAllowed, isAutomatedSendBlocked } from './automatedSendStop';
import { classifyError } from '../utils/errorClassifier';
import { advancePipelineStage } from './pipelineService';
import { detectSignalsForRecentSessions } from './behavioralSignalService';
import { recomputeRecentIntentScores } from './intentScoringService';
import { evaluateBehavioralTriggers } from './behavioralTriggerService';
import { recomputeActiveOpportunityScores } from './opportunityScoringService';
import { getSetting } from './settingsService';
import { redactForLogs } from '../utils/piiRedaction';
import { partitionNotifiable, isNotificationSuppressed, isSessionStudentEmailOff } from './notifications/enrollmentNotificationSuppression';
import { staleCutoff, resolveMaxAgeDays, CLAIM_CANDIDATES_SQL, isRetryableGateBlock } from './scheduledActionPolicy';
import {
  renewClaim, recoverStaleActions as recoverStaleActionsLeased, recoveryLogLines,
} from './scheduling/claimLease';
import { evaluateSend } from './communicationSafetyService';
import type { SendChannel } from './communicationSafetyService';
import { sendSmsViaGhl, addContactNote, syncLeadToGhl } from './ghlService';
import { logCommunication } from './communicationLogService';
import { mayaMemoryBlock } from './maya/mayaMemory';
import { buildUnsubscribeUrl } from './unsubscribeTokenService';
import type { CampaignChannel } from '../models/ScheduledEmail';
import {
  getUpcomingSessions, getSessionsToMarkLive, getSessionsToMarkCompleted,
  detectAbsentParticipants, computeAllReadinessScores,
} from './acceleratorService';
import { finalizeSessionAttendance } from './liveSessionAttendanceService';
import { generateSessionRecap } from './sessionRecapService';
import { ensureSessionMeetLink } from './meetingService';
import { postLiveClassQrToRoom } from './liveClassQrService';
import { sendSessionReminder, sendMissedSessionEmail, sendAbsenceAlert } from './emailService';
// OH-6. `classInstant` is the one helper that turns a session_date plus a
// start_time into a real instant in Central, and it is imported rather than
// re-derived here on purpose: OH-1 existed because two services each kept their
// own idea of what Central means, and the Open House was advertised six hours
// wrong for it.
import { classInstant } from './centralDate';
import { hoursUntil, openHouseEventIdOf, reminderWindowFor } from './openHouseReminderPolicy';
import { listRegistrationsAwaitingReminder, markRegistrationReminded } from './openHouseReminders';
import LiveSession from '../models/LiveSession';
import RoomBooking from '../models/RoomBooking';
import CommunityRoom from '../models/CommunityRoom';
import { ingestRecordingForSession, ingestRecordingForBooking, ingestRecordingForRoom } from './sessionRecordingService';
import { attachClassNotesForSession } from './sessionClassNotesService';
import { extractZoomMeetingId, findRecordingInstancesByMeetingId } from './zoomService';
import { instrumentCronJob } from './cronInstrumentation';
import { heldBySendStop } from './scheduling/schedulerSendStop';
import { recomputeAllMilestonePromotions } from './progression/milestoneSweep';
import { registerExplorerNightlySequence } from './scheduling/explorerNightlySequence';
import { registerGrowthJourneyCrons } from './scheduling/growthJourneyCrons';
import { registerAdSpendCrons } from './scheduling/adSpendCrons';
import { registerChatConversationCrons } from './scheduling/chatConversationCrons';
import { registerVisitorGeoCrons } from './scheduling/visitorGeoCrons';
import { registerPlanRepoSyncCrons } from './scheduling/planRepoSyncCrons';
import { registerBoardTicketSyncCrons } from './scheduling/boardTicketSyncCrons';
import { registerWeeklyLiveBuzzWatchCrons } from './scheduling/weeklyLiveBuzzWatchCrons';
import { runContentSync } from './explorerGrowth/content/runContentSync';
import {
  isWithinSendWindow,
  isWithinCallSchedule,
  getCampaignSettingsFromRecord,
} from './campaignSendWindow';
import { voiceCallTypeForAction, voicePauseMs, dialFailureRecord } from './voice/voiceDialPolicy';
import { mirrorToGhlInBackground } from './ghlMirrorService';
import { pacedLimit, minutesUntil, REMAINING_STATUSES } from './campaignPacing';
// OH1o: the wrapper (signature + legal footer) lives in its own module so Explorer Growth emails get the same one.
import { wrapEmailHtml } from './email/campaignEmailWrapper';

let transporter: nodemailer.Transporter | null = null;

function getTransporter() {
  if (!transporter) {
    // Prefer Mandrill SMTP relay when API key is set
    if (env.mandrillApiKey) {
      transporter = nodemailer.createTransport({
        host: 'smtp.mandrillapp.com',
        port: 587,
        secure: false,
        auth: {
          user: 'apikey',
          pass: env.mandrillApiKey,
        },
      });
      console.log('[Scheduler] Using Mandrill SMTP relay for email delivery');
    } else if (env.smtpUser && env.smtpPass) {
      transporter = nodemailer.createTransport({
        host: env.smtpHost,
        port: env.smtpPort,
        secure: env.smtpPort === 465,
        auth: {
          user: env.smtpUser,
          pass: env.smtpPass,
        },
      });
    }
  }
  return transporter;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '  - ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Get the current accelerator batch, for dynamic context in templates and AI generation.
 *
 * C10.15. This used to be `status: 'open'` ordered by `start_date ASC`, with no type filter and
 * no date filter, and the two missing terms made it return the wrong thing in production.
 *
 * MEASURED 2026-11-06, against production: the open cohorts were `Explorer - Prospects`
 * (12 July 2026, cohort_type 'explorer'), `AI Internship` (15 Sept, 'ai_internship') and
 * `Cohort - November 2026` (7 Dec, 'accelerator'). Sorted ascending by start_date it returned
 * **Explorer - Prospects, 12 July** - the prospect bucket, and a date nearly four months old.
 * Every template rendering `{{cohort_name}}` or `{{cohort_start}}` named that, and the same
 * value was stamped onto payment_readiness actions as `metadata.cohort_start_date`.
 *
 * WHY THAT WAS WORSE THAN A COSMETIC BUG. The guard above (`cohort already started`, line ~580)
 * cancels a payment_readiness action when `now >= metadata.cohort_start_date`. Stamped with a
 * date in the past, that test is true the moment the action is written, so **the readiness
 * ladder cancelled itself**. 7 of the 10 actions that have ever carried a cohort_start_date are
 * cancelled. The ladder is what the monthly batch model depends on to collect payment, so this
 * had to be right before C10.13 wires placement to it.
 *
 * The two terms:
 *
 *   cohort_type: 'accelerator'  - 'explorer' is a prospect bucket and 'ai_internship' is a
 *                                 different programme; neither is a batch anybody enrols into
 *                                 here. (Those are the only three values in the table.)
 *   start_date >= today         - a batch's `start_date` holds its ORIENTATION date, so a past
 *                                 one is a finished event. Start-of-today rather than `now`, so
 *                                 the cohort stays selectable on its own orientation day.
 *
 * RETURNING null IS A SAFE OUTCOME, and better than the old behaviour. If no accelerator batch
 * has a future orientation, callers fall back to 'our next cohort' / 'soon', and no
 * `cohort_start_date` is stamped at all - which means the cancel guard cannot fire, because it
 * requires that field to be present. The old code could not return null while any cohort of any
 * type was open, so it always had something wrong to say.
 */
export async function getNextCohort(): Promise<{ name: string; start_date: string; seats_remaining: number } | null> {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const cohort = await Cohort.findOne({
    where: {
      status: 'open',
      cohort_type: 'accelerator',
      start_date: { [Op.gte]: startOfToday },
    } as any,
    order: [['start_date', 'ASC']],
  });
  if (!cohort) return null;
  return {
    name: cohort.name,
    start_date: cohort.start_date,
    seats_remaining: cohort.max_seats - cohort.seats_taken,
  };
}

/** Attempt AI generation for an action. Returns true if content was generated. */
async function generateAIContent(action: InstanceType<typeof ScheduledEmail>): Promise<boolean> {
  // If no AI instructions, skip AI generation (backward compat — use existing body)
  if (!action.ai_instructions) return false;

  try {
    const lead = await Lead.findByPk(action.lead_id);
    if (!lead) return false;

    const channel = (action.channel || 'email') as CampaignChannel;
    const conversationHistory = await buildConversationHistory(action.lead_id);
    const nextCohort = await getNextCohort();

    // Load campaign context if linked
    let campaignContext: any = undefined;
    let campaignRef: any = null;
    if (action.campaign_id) {
      campaignRef = await Campaign.findByPk(action.campaign_id);
      if (campaignRef) {
        campaignContext = {
          type: campaignRef.type,
          name: campaignRef.name,
          step_goal: action.metadata?.step_goal || undefined,
          step_number: action.step_index,
          total_steps: undefined, // Could be loaded from sequence if needed
          system_prompt: campaignRef.ai_system_prompt || undefined,
        };
      }
    }

    // Autonomous mode: variant selection
    if (campaignRef && (campaignRef as any).campaign_mode === 'autonomous') {
      try {
        const { selectVariantForSend } = require('./campaignEvolutionService');
        const variant = await selectVariantForSend(action.campaign_id, action.step_index, channel);
        if (variant) {
          // Use variant's override instructions if available
          if (variant.ai_instructions_override) {
            (action as any).ai_instructions = variant.ai_instructions_override;
          }
          // Track which variant was used
          const meta = { ...(action.metadata || {}), variant_id: variant.id, variant_label: variant.variant_label };
          await action.update({ metadata: meta });
          await variant.increment('sends');
        }
        // Increment sends_since_last_evolution
        const evoConfig = (campaignRef as any).evolution_config;
        if (evoConfig) {
          evoConfig.sends_since_last_evolution = (evoConfig.sends_since_last_evolution || 0) + 1;
          await campaignRef.update({ evolution_config: evoConfig });
        }
      } catch (evoErr: any) {
        // Non-critical — proceed with original content
        console.warn(`[Scheduler] Variant selection failed for ${action.id}:`, evoErr.message);
      }
    }

    // Build enriched lead data for AI personalization
    const leadData: Record<string, any> = {
      name: lead.name,
      company: lead.company || undefined,
      title: lead.title || undefined,
      industry: lead.industry || undefined,
      lead_score: lead.lead_score || undefined,
      source_type: lead.lead_source_type || undefined,
      interest_area: lead.interest_area || undefined,
      email: lead.email,
      phone: lead.phone || undefined,
      technology_stack: lead.technology_stack || undefined,
      annual_revenue: lead.annual_revenue || undefined,
      employee_count: lead.employee_count || undefined,
      company_size: lead.company_size || undefined,
      lead_temperature: lead.lead_temperature || undefined,
      pipeline_stage: lead.pipeline_stage || undefined,
      status: lead.status || undefined,
      interest_level: lead.interest_level || undefined,
      evaluating_90_days: lead.evaluating_90_days || undefined,
      notes: lead.notes || undefined,
      linkedin_url: lead.linkedin_url || undefined,
      source: lead.source || undefined,
      form_type: lead.form_type || undefined,
      alumni_context: lead.alumni_context || undefined,
    };

    // Load ICP profile intelligence (pain indicators, buying signals) for this campaign
    if (action.campaign_id) {
      try {
        const { ICPProfile } = require('../models');
        const profiles = await ICPProfile.findAll({
          where: { campaign_id: action.campaign_id },
          order: [['role', 'ASC']],
          limit: 1,
        });
        if (profiles.length > 0) {
          if (profiles[0].pain_indicators?.length) leadData.pain_indicators = profiles[0].pain_indicators;
          if (profiles[0].buying_signals?.length) leadData.buying_signals = profiles[0].buying_signals;
        }
      } catch (err: any) {
        // Non-critical — proceed without ICP intelligence
      }
    }

    // Look up the lead's upcoming strategy call for appointment-aware messaging
    let appointmentContext: { scheduled_at: string; timezone: string; meet_link: string } | undefined;
    try {
      const strategyCall = await StrategyCall.findOne({
        where: { lead_id: action.lead_id, scheduled_at: { [Op.gte]: new Date() } },
        order: [['scheduled_at', 'ASC']],
      });
      if (strategyCall) {
        appointmentContext = {
          scheduled_at: (strategyCall as any).scheduled_at.toISOString(),
          timezone: (strategyCall as any).timezone || 'America/Chicago',
          meet_link: (strategyCall as any).meet_link || '',
        };
      }
    } catch { /* non-critical */ }

    // Build Composite Context Graph for grounded AI generation
    let compositeContext: any = undefined;
    if (action.campaign_id) {
      try {
        const { buildCompositeContext } = require('./contextGraphService');
        compositeContext = await buildCompositeContext(action.lead_id, action.campaign_id, action.step_index || 0);
      } catch (ctxErr: any) {
        console.warn(`[Scheduler] Context graph build failed for action ${action.id}: ${ctxErr.message}`);
        // Non-critical — falls back to legacy prompt builder
      }
    }

    // If scheduled_email metadata carries original_campaign_type (stamped by Ali outreach
    // enrollment), inject it into the composite context as a fallback so AI instructions
    // that reference metadata.original_campaign_type see it even if context graph missed it.
    const metaOrigType = action.metadata?.original_campaign_type;
    if (metaOrigType && compositeContext && compositeContext.campaign) {
      // Only override if context graph returned the generic 'executive_outreach'
      if (compositeContext.campaign.type === 'executive_outreach') {
        compositeContext.campaign.type = metaOrigType;
        const isAlumni = metaOrigType.includes('alumni');
        const isCold = metaOrigType.includes('cold');
        compositeContext.campaign.senderRelationship = isAlumni
          ? 'This lead is a Colaberry Data Analytics/BI bootcamp graduate. They have NOT taken the AI Leadership Accelerator — it is a completely new program. Reference their data analytics background and career growth through Colaberry. Be warm but do NOT say they went through the Accelerator or imply prior familiarity with this program.'
          : isCold
          ? 'This is a COLD prospect. They do NOT know Ali or Colaberry. Do not presume familiarity. Be professional and reference their role/company.'
          : compositeContext.campaign.senderRelationship;
      }
    }

    // Build context_notes with original_campaign_type for AI instruction references
    let contextNotes = action.metadata?.ai_context_notes || '';
    if (metaOrigType) {
      contextNotes = `${contextNotes ? contextNotes + '\n' : ''}ORIGINAL CAMPAIGN TYPE: ${metaOrigType}`;
    }

    // OH1: an Open House countdown step is written from the EVENT, not the sales
    // pipeline. No cohort or seats (nothing to sell), and the only link allowed is the
    // event's own Join link. What the person has been doing on the platform is added so
    // Maya can relate to it (Ali, 2026-11-17: "relate to what they are doing, but not try
    // to sell").
    // OH1f: this email's one piece from the content brain, read live (openHouseBrain.ts), and
    // the full text of the countdown emails this person already got, so the AI builds on them
    // instead of re-saying them (the shared context keeps only 300 characters of each).
    const brainPiece = action.metadata?.event_countdown
      ? await (async () => {
          try {
            const { gatherBrainPiece } = await import('./openHouseBrain');
            return await gatherBrainPiece(action.metadata?.brain_piece, String(lead.id));
          } catch (err: any) {
            console.warn(`[Scheduler] Countdown brain piece failed for lead ${lead.id}: ${err?.message}`);
            return null;
          }
        })()
      : null;
    const earlierCountdown: Array<{ subject: string; body: string; sent_at: Date }> = action.metadata?.event_countdown
      ? await sequelize.query<{ subject: string; body: string; sent_at: Date }>(
          `SELECT subject, body, COALESCE(sent_at, updated_at) AS sent_at FROM scheduled_emails
            WHERE lead_id = :leadId AND campaign_id = :campaignId AND status = 'sent' AND channel = 'email'
              AND (metadata->>'event_starts_at') = :startsAt
              AND id <> :id ORDER BY COALESCE(sent_at, updated_at)`,
          // Same Open House only: a second registration must not count the first event's emails.
          { replacements: { leadId: action.lead_id, campaignId: action.campaign_id, id: action.id, startsAt: String(action.metadata?.event_starts_at || '') }, type: QueryTypes.SELECT },
        ).catch(() => [])
      : [];
    if (action.metadata?.event_countdown && earlierCountdown.length > 0) {
      if (!compositeContext) compositeContext = {};
      const others = (compositeContext.previousMessages || []).filter(
        (m: any) => !earlierCountdown.some((e) => e.subject === m.subject));
      compositeContext.previousMessages = [
        ...earlierCountdown.map((e) => ({
          channel: 'email', subject: e.subject, bodyPreview: e.body,
          sentAt: new Date(e.sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        })),
        ...others,
      ];
    }

    const eventCountdown = action.metadata?.event_countdown ? {
      title: String(action.metadata.event_title || 'Colaberry Open House'),
      when: String(action.metadata.event_when || ''),
      join_url: String(action.metadata.event_join_url || ''),
      minutes_before: Number(action.metadata.minutes_before_event ?? 0),
      // OH1d: the person's 360 profile in labelled sections (what they did, where they are,
      // momentum), not one sentence. Each section fails on its own and is logged.
      person_profile: await (async () => {
        try {
          const { gatherPersonProfile, renderPersonProfile } = await import('./openHouseProfile');
          return renderPersonProfile(await gatherPersonProfile(lead.email, Number(lead.id)));
        } catch (err: any) {
          console.error(`[Scheduler] Countdown profile failed for lead ${lead.id}:`, err?.message);
          return '';
        }
      })(),
      step_goal: (action.metadata?.step_goal as string) || undefined,
      // OH1f: a step with a brain piece gets exactly that piece's links; a step from before
      // OH1f keeps the Today page as its one extra link.
      portal_url: brainPiece ? undefined : (await import('./openHouseCountdown')).PORTAL_TODAY_URL,
      content_piece: brainPiece?.block || undefined,
      extra_links: brainPiece?.allowedLinks || [],
      // OH1g: the one memory (every channel, both directions) replaces the countdown-only view in the prompt;
      // `earlierCountdown` above still feeds the repetition check on the full bodies. Never throws ('' = none).
      memory_timeline: (await mayaMemoryBlock({ leadId: Number(lead.id) }, { limit: 20, maxChars: 3500 })) || undefined,
    } : undefined;
    if (eventCountdown && compositeContext?.allowedUrls) {
      compositeContext.allowedUrls = {
        booking: eventCountdown.join_url,
        landingPage: eventCountdown.join_url,
        mainSite: 'https://enterprise.colaberry.ai',
      };
    }
    // OH1w: an Open House follow-up has no booking link to offer; its only links are the ones
    // listed for this person (their Today page, or the sign-up page and the recording).
    const eventFollowup = !!action.metadata?.event_followup;
    if (eventFollowup && compositeContext?.allowedUrls) {
      const primary = String(action.metadata?.primary_link || 'https://enterprise.colaberry.ai');
      compositeContext.allowedUrls = { booking: primary, landingPage: primary, mainSite: 'https://enterprise.colaberry.ai' };
    }

    const genParams = {
      channel: channel as 'email' | 'sms' | 'voice',
      ai_instructions: action.ai_instructions,
      tone: action.metadata?.ai_tone || undefined,
      context_notes: contextNotes || undefined,
      lead: leadData as any,
      conversationHistory,
      campaignContext,
      cohortContext: nextCohort && !eventCountdown ? {
        name: nextCohort.name,
        start_date: nextCohort.start_date,
        seats_remaining: nextCohort.seats_remaining,
      } : undefined,
      appointmentContext: eventCountdown ? undefined : appointmentContext,
      compositeContext,
      eventContext: eventCountdown,
    };
    const result = await generateMessage(genParams);

    // Enterprise cold profile (2026-12-06): screen the draft; one rewrite with the problems
    // stated; if it still fails, hold it (the caller cancels the step, reason
    // enterprise_cold_copy_held) instead of sending a draft that breaks the format.
    if (channel === 'email' && !eventCountdown && compositeContext?.campaign?.promptProfile === 'enterprise_cold') {
      const { draftEnterpriseCold } = await import('./campaignPromptProfiles/enterpriseColdDraft');
      const drafted = await draftEnterpriseCold(genParams as any, result, generateMessage);
      // Record what this email was given (industry entry, stories offered): see enterpriseColdTrace.
      const { coldInputsTrace } = await import('./campaignPromptProfiles/enterpriseColdTrace');
      const coldTrace = { enterprise_cold: coldInputsTrace(compositeContext), enterprise_cold_rewrites: drafted.rewrites };
      if (!drafted.ok) {
        await action.update({ metadata: { ...(action.metadata || {}), ...coldTrace, ai_held: drafted.problems, ai_model: drafted.result.model } } as any);
        await action.reload();
        console.warn(`[Scheduler] Enterprise cold draft held for action ${action.id}: ${drafted.problems.join('; ')}`);
        return false;
      }
      await action.update({ metadata: { ...(action.metadata || {}), ...coldTrace } } as any);
      result.subject = drafted.result.subject;
      result.body = drafted.result.body;
      result.tokens_used = drafted.result.tokens_used;
    }

    // OH1: the AI draft of a countdown email must pass the screen (no price, offer,
    // discount or "free"; the Join link present; no other links). A draft that fails
    // is NOT sent: the step keeps its safe fallback body, and the reason is recorded.
    if (eventCountdown && (channel === 'email' || channel === 'sms')) {
      const { screenEventReminderCopy, softenIdioms } = await import('./openHouseCountdown');
      // OH1e: "feel ___ to" / "what we offer" are rewritten, not rejected (see softenIdioms).
      if (result.subject) result.subject = softenIdioms(result.subject);
      if (result.body) result.body = softenIdioms(result.body);
      const problems = screenEventReminderCopy(result.subject || action.subject || '', result.body || '', eventCountdown.join_url, eventCountdown.extra_links);
      // OH1f: a draft that re-says an earlier countdown email is not sent either.
      const { repetitionScore, REPETITION_LIMIT } = await import('./openHouseBrain');
      const rep = repetitionScore(result.body || '', earlierCountdown.map((e) => e.body));
      if (rep > REPETITION_LIMIT) problems.push(`repeats an earlier email (${Math.round(rep * 100)}% of its phrases)`);
      if (problems.length > 0) {
        await action.update({
          metadata: { ...(action.metadata || {}), ai_rejected: problems, ai_model: result.model },
        } as any);
        await action.reload();
        console.warn(`[Scheduler] Countdown AI draft rejected for action ${action.id}: ${problems.join('; ')}. Sending the fallback.`);
        return false;
      }
    }

    // OH1w: an Open House follow-up's AI draft passes the same screen as the countdown (no price,
    // offer, discount or no-cost word; no placeholder; only this person's listed links). A draft
    // that fails is NOT sent: the row keeps the approved fixed copy, and the reason is recorded.
    if (eventFollowup && channel === 'email') {
      const { screenMayaCopy } = await import('./openHouseCountdown');
      const screened = screenMayaCopy({
        subject: result.subject || action.subject || '', body: result.body || '',
        allowedLinks: Array.isArray(action.metadata?.allowed_links) ? action.metadata.allowed_links : [], soften: true,
      });
      if (screened.problems.length > 0) {
        await action.update({ metadata: { ...(action.metadata || {}), ai_rejected: screened.problems, ai_model: result.model } } as any);
        await action.reload();
        console.warn(`[Scheduler] Follow-up AI draft rejected for action ${action.id}: ${screened.problems.join('; ')}. Sending the approved copy.`);
        return false;
      }
      result.subject = screened.subject;
      result.body = screened.body;
    }

    // Update the action with AI-generated content
    const updates: Record<string, any> = {
      body: result.body,
      ai_generated: true,
      metadata: {
        ...(action.metadata || {}),
        ai_tokens_used: result.tokens_used,
        ai_model: result.model,
      },
    };
    if (result.subject && channel === 'email') {
      updates.subject = result.subject;
    }

    await action.update(updates);
    // Reload to get fresh values
    await action.reload();

    console.log(`[Scheduler] AI generated ${channel} content for action ${action.id} (${result.tokens_used} tokens)`);
    return true;
  } catch (err: any) {
    console.error(`[Scheduler] AI generation failed for action ${action.id}:`, err.message);
    // If existing body has content, we can fall back to it
    if (action.body && action.body.trim().length > 0) {
      console.log(`[Scheduler] Falling back to template content for action ${action.id}`);
      return false;
    }
    // No fallback content available — throw to trigger retry/fallback
    throw new Error(`AI generation failed and no fallback content: ${err.message}`);
  }
}

// Send/call window predicates now live in campaignSendWindow.ts so the campaign
// watchdog can share them without importing this module (which would be circular).

// ── Auto-Pacing: spread emails evenly across the send window ──────────────

const pacedLimitCache = new Map<string, { limit: number; ts: number }>();
const PACED_CACHE_TTL = 5 * 60 * 1000; // cache per scheduler cycle (5 min)

async function calculatePacedLimit(
  campaignId: string,
  settings: Record<string, any>,
): Promise<number> {
  const fallback = settings.max_leads_per_cycle || 10;

  // Return cached value if fresh (avoids re-querying every action in the same cycle)
  const cached = pacedLimitCache.get(campaignId);
  if (cached && Date.now() - cached.ts < PACED_CACHE_TTL) return cached.limit;

  try {
    // Count pending actions for this campaign that are due today
    const tz = settings.send_timezone || settings.call_timezone || 'America/Chicago';
    const nowStr = new Date().toLocaleString('en-US', { timeZone: tz });
    const nowLocal = new Date(nowStr);

    const endOfDay = new Date(nowLocal);
    endOfDay.setHours(23, 59, 59, 999);

    // Count pending AND processing: this pass has already claimed its batch (pending ->
    // processing), so counting pending alone read 0 when the rest of the day fit in one
    // claim and fell back to max_leads_per_cycle (the 2026-12-07 burst). See campaignPacing.
    const remainingToday = await ScheduledEmail.count({
      where: {
        campaign_id: campaignId,
        status: { [Op.in]: [...REMAINING_STATUSES] },
        scheduled_for: { [Op.lte]: endOfDay },
      },
    });
    const limit = pacedLimit({
      remainingToday,
      minutesRemaining: minutesUntil(nowLocal, settings.send_time_end || '17:00'),
      fallback,
    });

    pacedLimitCache.set(campaignId, { limit, ts: Date.now() });
    return limit;
  } catch (err: any) {
    console.warn(`[Scheduler] Pacing count failed for campaign ${campaignId}, using max_leads_per_cycle: ${err?.message}`);
    return fallback;
  }
}

async function processScheduledActions(): Promise<void> {
  const processorId = `proc_${process.pid}_${Date.now()}`;

  // Stop guard R2: the kill switch is read FIRST, strictly. On or unreadable, this pass touches
  // nothing (no reconcile, expiry, claim, AI or send). Off, it first holds what a stop left
  // behind (scheduling/killSwitchQueueHold.ts), so turning the flag off never releases anything.
  const pass = await openQueuePass();
  if (!pass) {
    try {
      const { setSetting } = require('./settingsService');
      await setSetting('scheduler_heartbeat', new Date().toISOString());
    } catch (err: unknown) {
      // Non-blocking, but never silent (the readSchedulerPause pattern in launchSafety.ts).
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'backend',
        event: 'scheduler_heartbeat_write_failed', outcome: 'failure', error_class: classifyError(err),
        context: { stopped_pass: true },
      }));
    }
    return;
  }

  // Self-heal sends stranded in 'pending' after the email actually went out (e.g. a restart
  // between send and status-update). Runs each cycle; ~0 rows in steady state. This is what
  // unclogs the fetch when the queue fills with already-sent rows.
  await reconcileStrandedSends();

  // Expire "zombie" actions before claiming. An action whose scheduled_for is
  // well in the past should never fire (a months-old sequence step sending today
  // is wrong, not late). Without this the per-lead daily cap re-defers such
  // actions to "tomorrow" forever, so they never drain and send_throughput stays
  // red (730 Mar-May zombies, 2026-06-23 / CC-20260623-q8m4). One bulk UPDATE per
  // tick; affects 0 rows in steady state. Configurable via setting
  // `scheduled_action_max_age_days` (0/negative disables).
  try {
    const maxAgeDays = resolveMaxAgeDays(await getSetting('scheduled_action_max_age_days'));
    if (maxAgeDays > 0) {
      const cutoff = staleCutoff(new Date(), maxAgeDays);
      const [, expiredMeta] = await sequelize.query(
        // `blocked_reason` is written ALONGSIDE `expired_reason`, and that is the fix rather
        // than a tidy-up. `expired_reason` is read by nothing: reconcileExecutions.ts:70 and
        // journeyHealth.ts:163 both key on `blocked_reason`, so every row auto-expired here
        // recorded a reason and still reported downstream as 'unknown'. These rows were part
        // of the unexplained population this ticket is about, not an exception to it.
        // `expired_reason` is kept so anything already reading it keeps working.
        `UPDATE scheduled_emails
            SET status = 'cancelled',
                metadata = COALESCE(metadata, '{}'::jsonb)
                  || jsonb_build_object('expired_stale_at', NOW(),
                                        'expired_reason', :reason,
                                        'blocked_reason', 'auto_expired_stale')
          WHERE status = 'pending'
            AND COALESCE((metadata->>'original_scheduled_for')::timestamptz, scheduled_for) < :cutoff`,
        { replacements: { cutoff, reason: `auto-expired: >${maxAgeDays}d past scheduled_for` } }
      );
      const expiredCount = (expiredMeta as any)?.rowCount ?? 0;
      if (expiredCount > 0) {
        console.log(`[Scheduler] Expired ${expiredCount} stale scheduled action(s) (>${maxAgeDays}d past scheduled_for)`);
      }
    }
  } catch (err: any) {
    console.error('[Scheduler] stale-action expiry failed (non-blocking):', err.message);
  }

  // Atomically claim pending actions. THERE IS NO `FOR UPDATE SKIP LOCKED` HERE, despite what
  // this comment said until 2026-10-18 — the words appeared nowhere else in this file, and
  // naming a mechanism that is not present is worse than naming none, because the real one then
  // looks redundant.
  //
  // WHAT ACTUALLY PREVENTS TWO SENDERS CLAIMING THE SAME ROW is the `AND status = 'pending'`
  // predicate on the UPDATE below. The candidate SELECT takes no locks, so two instances can and
  // do pick the same ids. The UPDATE is what decides: the second one blocks on the first's row
  // locks, and under READ COMMITTED it RE-EVALUATES its WHERE clause once those locks are
  // released. By then the rows read `processing`, so it matches none and `RETURNING` hands back
  // an empty set. Each row is claimed exactly once.
  //
  // THAT PREDICATE IS THE LOCK. It looks redundant — the rows were just selected as pending —
  // and deleting it would leave every test passing while three concurrent senders on production
  // claimed the same rows and emailed real people twice.
  //
  // It is not yet covered by a race test: proving it means exercising the claim without the send
  // path, which needs this block extracted into its own exported function. Recorded in
  // `docs/project-lifecycle/carried-forward-obligations.md` rather than folded in here, because
  // restructuring a live email scheduler is not a comment fix.
  let pendingActions: InstanceType<typeof ScheduledEmail>[];
  try {
    const t = await sequelize.transaction();
    try {
      // Round-robin across campaigns: up to 10 per campaign, 40 total; Open House
      // countdown rows first and up to 40 (OH1s, see scheduledActionPolicy).
      // Two-step: first identify IDs (with window function), then lock+update
      const candidates = await sequelize.query(CLAIM_CANDIDATES_SQL, { type: QueryTypes.SELECT, transaction: t });

      const candidateIds = (candidates as any[]).map((r: any) => r.id);
      if (candidateIds.length === 0) {
        await t.commit();
        // Still write heartbeat even when nothing to process
        try {
          const { setSetting } = require('./settingsService');
          await setSetting('scheduler_heartbeat', new Date().toISOString());
        } catch { /* non-blocking */ }
        return;
      }

      const claimed = await sequelize.query(`
        UPDATE scheduled_emails
        SET status = 'processing',
            processing_started_at = NOW(),
            processor_id = :processorId
        WHERE id IN (:ids)
          AND status = 'pending'
        RETURNING *
      `, {
        replacements: { processorId, ids: candidateIds },
        type: QueryTypes.SELECT,
        transaction: t,
      });
      await t.commit();

      // Wrap raw results as ScheduledEmail instances
      pendingActions = claimed.map((row: any) => ScheduledEmail.build(row, { isNewRecord: false }));
    } catch (err) {
      await t.rollback();
      throw err;
    }
  } catch (err: any) {
    console.error(`[Scheduler] Failed to claim actions:`, err.message);
    return;
  }

  if (pendingActions.length === 0) return;

  console.log(`[Scheduler] Processing ${pendingActions.length} scheduled actions (${processorId})`);

  // Interleave actions across campaigns to spread API load
  // Instead of [A,A,A,B,B,B] process as [A,B,A,B,A,B]
  const byCampaign: Record<string, typeof pendingActions> = {};
  for (const a of pendingActions) {
    const cid = a.campaign_id || '_none_';
    (byCampaign[cid] = byCampaign[cid] || []).push(a);
  }
  const interleaved: typeof pendingActions = [];
  const queues = Object.values(byCampaign);
  let maxLen = 0;
  for (const q of queues) if (q.length > maxLen) maxLen = q.length;
  for (let i = 0; i < maxLen; i++) {
    for (const q of queues) {
      if (i < q.length) interleaved.push(q[i]);
    }
  }

  // Group actions by campaign and apply per-campaign pacing
  const campaignCache: Record<string, any> = {};
  const campaignProcessed: Record<string, number> = {};
  const dailyCallCount: Record<string, number> = {};

  for (const action of interleaved) {
    const channel = (action.channel || 'email') as CampaignChannel;
    const campaignId = action.campaign_id || '_none_';

    // Re-assert ownership before doing anything with this row, and push the lease out.
    //
    // We claimed up to 40 rows in one go and have been pacing between sends ever since, so by
    // now this batch may have been running longer than the staleness threshold. If so, recovery
    // handed this row back and another scheduler process may already have sent it. `action` is
    // the copy we loaded at claim time and knows none of that; sending from it is how the same
    // lead gets the same message twice. A failed renewal means the row is no longer ours.
    if (!(await renewClaim(action.id, processorId))) {
      console.log(`[Scheduler] Action ${action.id} no longer owned by ${processorId}, skipping`);
      continue;
    }

    // Stop guard R2 (trace 2.4): the switch may have turned on partway through this batch.
    const rowStop = await readStopForQueue();
    if (rowStop !== 'off') {
      await releaseBatchForStop(processorId, rowStop);
      break;
    }

    // Load campaign settings (cached)
    let campaignSettings: Record<string, any> = {};
    if (action.campaign_id && !campaignCache[campaignId]) {
      const campaign = await Campaign.findByPk(action.campaign_id);
      if (campaign) {
        campaignCache[campaignId] = campaign;
        campaignSettings = getCampaignSettingsFromRecord(campaign);
      }
    } else if (campaignCache[campaignId]) {
      campaignSettings = getCampaignSettingsFromRecord(campaignCache[campaignId]);
    }

    // Guard: skip actions for non-active campaigns (archived, paused, completed, draft)
    const cachedCampaign = campaignCache[campaignId];
    if (cachedCampaign && cachedCampaign.status !== 'active') {
      // Stop guard R2 (trace 2.5): a campaign the kill switch paused is HELD, not cancelled.
      const heldBy = cachedCampaign.status === 'paused' ? pass.heldCampaigns.get(String(action.campaign_id)) : undefined;
      if (heldBy) {
        await holdClaimedRow(action.id, heldBy);
        console.log(`[Scheduler] Held action ${action.id}: campaign ${campaignId} was paused by the kill switch`);
        continue;
      }
      await cancelScheduledMessage(action, `campaign_${cachedCampaign.status}`);
      console.log(`[Scheduler] Cancelled action ${action.id} — campaign ${campaignId} is ${cachedCampaign.status}`);
      continue;
    }

    // OH1: an Open House countdown step is never sent once the Open House has begun.
    // It can still be pending past its time (pacing, the send window, a busy queue),
    // and "See you tomorrow" arriving after the event is worse than silence.
    if (action.metadata?.event_countdown && action.metadata?.event_starts_at
      && Date.now() >= new Date(action.metadata.event_starts_at).getTime()) {
      await cancelScheduledMessage(action, 'event_already_started');
      console.log(`[Scheduler] Cancelled countdown step ${action.id}: the Open House has started`);
      continue;
    }

    // OH1z / AL1: a step marked stop_if_paid (the later Open House follow-ups, the DA alumni
    // campaign) is never sent to someone who has paid to enroll by then.
    if (action.metadata?.stop_if_paid && action.to_email) {
      const { hasPaidMembership } = await import('./openHouseFollowup');
      if (await hasPaidMembership(action.to_email)) {
        await cancelScheduledMessage(action, 'enrollment_already_paid');
        console.log(`[Scheduler] Cancelled follow-up step ${action.id}: already a paid member`);
        continue;
      }
    }

    // Guard: skip payment_readiness actions if enrollment is already paid
    if (cachedCampaign && cachedCampaign.type === 'payment_readiness' && action.to_email) {
      const paidEnrollment = await Enrollment.findOne({
        where: { email: action.to_email, payment_status: 'paid' },
      });
      if (paidEnrollment) {
        await cancelScheduledMessage(action, 'enrollment_already_paid');
        console.log(`[Scheduler] Cancelled payment reminder ${action.id} — enrollment already paid (${action.to_email})`);
        continue;
      }
    }

    // Guard: cancel payment_readiness actions if cohort has already started
    if (cachedCampaign && cachedCampaign.type === 'payment_readiness' && action.metadata?.cohort_start_date) {
      const cohortStart = new Date(action.metadata.cohort_start_date);
      if (new Date() >= cohortStart) {
        await cancelScheduledMessage(action, 'cohort_already_started');
        console.log(`[Scheduler] Cancelled payment reminder ${action.id} — cohort already started (${action.metadata.cohort_start_date})`);
        continue;
      }
    }

    // Pacing: spread emails evenly across the send window.
    // OH1: an Open House countdown email or text is exempt. It is timed to the event,
    // and spreading "today's" sends to the end of the window would land them after the
    // Open House has started (where they are cancelled). Calls stay paced.
    const maxPerCycle = await calculatePacedLimit(campaignId, campaignSettings);
    campaignProcessed[campaignId] = (campaignProcessed[campaignId] || 0);
    const pacingExempt = !!action.metadata?.event_countdown && channel !== 'voice';
    if (!pacingExempt && campaignProcessed[campaignId] >= maxPerCycle) {
      // Reset back to pending so it can be picked up next cycle (don't leave stuck in processing)
      await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
      continue;
    }

    // Send window: skip email/SMS actions outside business hours (default 8 AM - 9 PM CT)
    if ((channel === 'email' || channel === 'sms') && action.campaign_id && Object.keys(campaignSettings).length > 0) {
      if (!isWithinSendWindow(campaignSettings)) {
        // Reset to pending so it's retried during business hours
        await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
        console.log(`[Scheduler] ${channel} action ${action.id} outside send window, deferred to business hours`);
        continue;
      }
      // AL1: a campaign with min_send_gap_minutes never sends two emails closer than that.
      const { sentTooRecently } = await import('./campaignSendGap');
      if (await sentTooRecently(action.campaign_id, campaignSettings)) {
        await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
        continue;
      }
    }

    // Call schedule: skip voice actions outside call window
    if (channel === 'voice' && action.campaign_id && Object.keys(campaignSettings).length > 0) {
      if (!isWithinCallSchedule(campaignSettings)) {
        await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
        console.log(`[Scheduler] Voice action ${action.id} outside call window, deferring`);
        continue;
      }
      // Daily call limit check
      dailyCallCount[campaignId] = (dailyCallCount[campaignId] || 0);
      const maxDailyCalls = campaignSettings.max_daily_calls || 50;
      if (dailyCallCount[campaignId] >= maxDailyCalls) {
        // Reset back to pending so it can be picked up next cycle
        await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
        console.log(`[Scheduler] Daily call limit reached for campaign ${campaignId}`);
        continue;
      }
      dailyCallCount[campaignId]++;
    }

    try {
      // Step 0: Test action safety guard — block test actions targeting real domains
      if (action.is_test_action) {
        const testDomain = env.campaignTestEmailDomain;
        const email = action.to_email || '';
        const isTestDomain = email.endsWith(testDomain);

        if (!isTestDomain) {
          await cancelScheduledMessage(action, 'test_action_non_test_domain', { blocked_email: email });
          console.error(`[Scheduler] TEST EMAIL BLOCKED — action ${action.id} targeted non-test domain: ${email}`);
          continue;
        }
      }

      // Step 1: AI content generation (for all channels) — 60s timeout to prevent hanging
      await Promise.race([
        generateAIContent(action),
        new Promise((_, reject) => setTimeout(() => reject(new Error('AI content generation timed out after 60s')), 60000)),
      ]);

      // Enterprise cold: a draft that failed its screen twice is held, never sent as-is. The
      // held step is skipped and the next one scheduled, so one hold does not end the chapter.
      if (Array.isArray(action.metadata?.ai_held) && action.metadata.ai_held.length > 0) {
        const { holdAndContinue } = await import('./campaignPromptProfiles/enterpriseColdTrace');
        const { scheduleNextStep } = require('./sequenceService');
        await holdAndContinue(action, action.metadata.ai_held, { cancel: cancelScheduledMessage as any, scheduleNext: scheduleNextStep });
        continue;
      }

      // AL1: a "hybrid" step is Ali's approved text with one AI-written personal opening. The
      // opening is written and screened here (never throws; falls back to a plain line), and how
      // it was made is recorded on the row.
      if (action.metadata?.personal_opening && typeof action.body === 'string' && action.body.includes('{{personal_opening}}')) {
        const P = await import('./alumni/alumniPersonalOpening');
        const lead = await Lead.findByPk(action.lead_id);
        const ctx = P.openingContextFrom((lead as any)?.alumni_context);
        const step = Number(action.step_index || 0);
        // opening_mode 'template' (default): the fixed per-email sentence around their class. 'ai': written and screened.
        const opening = action.metadata?.opening_mode === 'ai'
          ? await P.writeOpening(ctx, String(action.metadata?.opening_theme || action.subject || ''), step)
          : { text: P.templateOpening(ctx, step), source: 'template' as const, problems: [] as string[] };
        await action.update({
          body: P.fillPersonalOpening(action.body, opening.text),
          metadata: { ...(action.metadata || {}), opening_source: opening.source, opening_problems: opening.problems },
        } as any);
        await action.reload();
      }

      // Step 2: Communication safety check (test mode, unsubscribe, rate limit)
      const safetyDecision = await evaluateSend({
        leadId: action.lead_id,
        campaignId: action.campaign_id,
        channel: channel as SendChannel,
        toEmail: action.to_email,
        toPhone: action.to_phone,
        source: 'scheduler',
      });

      if (!safetyDecision.allowed && isRetryableGateBlock(safetyDecision.blockedReason)) {
        // OH1s: "not now" (the global per-minute limit, or the scheduler pause), not "not
        // this person". Back to pending, sent on a later run. Cancelling here dropped real
        // messages for good whenever a burst crossed the limit.
        await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
        console.log(`[Scheduler] DEFERRED action ${action.id}: ${safetyDecision.blockedReason} (retried next run)`);
        continue;
      }

      if (!safetyDecision.allowed) {
        // The gate composes its own token family (brand_*, lead_*, consent_*, journey_hold:*),
        // so it is passed through rather than re-derived. A decision that somehow arrives
        // without a reason is recorded as such explicitly, because an empty string here would
        // read downstream as 'unknown' and be indistinguishable from the gap this ticket closes.
        await cancelScheduledMessage(
          action,
          (safetyDecision.blockedReason || 'safety_gate_reason_absent') as any
        );
        console.log(`[Scheduler] BLOCKED action ${action.id}: ${safetyDecision.blockedReason}`);
        continue;
      }

      if (safetyDecision.redirect) {
        if (safetyDecision.redirect.email && channel === 'email') {
          await action.update({
            to_email: safetyDecision.redirect.email,
            subject: `[TEST → ${action.to_email}] ${action.subject}`,
          } as any);
          await action.reload();
        }
        if (safetyDecision.redirect.phone && (channel === 'voice' || channel === 'sms')) {
          await action.update({
            to_phone: safetyDecision.redirect.phone,
            subject: `[TEST] ${action.subject}`,
          } as any);
          await action.reload();
        }
        console.log(`[Scheduler] TEST MODE: action ${action.id} redirected (${safetyDecision.deliveryMode})`);
      }

      // Cross-campaign daily cap: max 1 outbound communication per lead per 24h (all channels)
      // Exception: if the lead REPLIED today, we can continue the conversation
      // Exception (OH1): an Open House countdown step. The person asked for this event,
      // the steps are already spaced by the sequence, and the cap's "try again tomorrow"
      // would land a "starts soon" note after the Open House. The day here is the
      // database's (UTC) day, so a 6:30 PM CT and a 5:30 PM CT step the next day fall on
      // the same UTC date and the second would always be pushed past the event.
      // OH1f: the countdown's own steps are now at least 24 hours apart (pinned by
      // openHouseBrain.spacingProblems), so the exemption no longer lets it touch twice in a day.
      // And the Open House takes PRECEDENCE (Ali, 2026-11-18): any other campaign's touch that
      // would land within 24 hours of a countdown touch, sent or due, waits until 24 hours after it.
      // The rule lives in openHousePrecedence.ts; a follow-up of the SAME Open House is exempt
      // from that Open House's own countdown (Dec 4 fix: the thank-yous were held 5 hours).
      if (!action.metadata?.event_countdown) {
        const { openHousePrecedenceUntil } = await import('./openHousePrecedence');
        const until = await openHousePrecedenceUntil(action as any);
        if (until) {
          await action.update({ status: 'pending', scheduled_for: until, processing_started_at: null, processor_id: null } as any);
          console.log(`[Scheduler] Open House precedence: lead ${action.lead_id} has a countdown touch within 24h, action ${action.id} deferred to ${until.toISOString()}`);
          continue;
        }
      }
      if (!action.metadata?.event_countdown) {
        const [capCheck] = await sequelize.query(
          `SELECT
            (SELECT COUNT(*) FROM communication_logs WHERE lead_id = :leadId AND direction = 'outbound' AND created_at::date = CURRENT_DATE) as outbound_today,
            (SELECT COUNT(*) FROM communication_logs WHERE lead_id = :leadId AND direction = 'inbound' AND created_at::date = CURRENT_DATE) as inbound_today`,
          { replacements: { leadId: action.lead_id }, type: QueryTypes.SELECT }
        ) as any[];
        const outboundToday = parseInt(capCheck?.outbound_today || '0', 10);
        const inboundToday = parseInt(capCheck?.inbound_today || '0', 10);
        if (outboundToday >= 1 && inboundToday === 0) {
          const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
          tomorrow.setHours(14, 0, 0, 0);
          await action.update({ status: 'pending', scheduled_for: tomorrow, processing_started_at: null, processor_id: null } as any);
          console.log(`[Scheduler] Daily cap: lead ${action.lead_id} already got ${outboundToday} touch(es) today (no reply), deferred`);
          continue;
        }
      }

      // Stop guard R2 (trace 2.7): read the switch again just before the provider call. A block
      // throws AutomatedSendBlockedError, which the catch below hands back without an attempt.
      await assertAutomatedSendAllowed('campaign_queue');

            // Step 3: Send via appropriate channel
      switch (channel) {
        case 'email':
          await processEmailAction(action);
          break;
        case 'voice':
          await processVoiceAction(action);
          break;
        case 'sms':
          // GHL SMS ramp: enforce daily limit by level
          try {
            const SMS_LIMITS: Record<number, number> = { 1: 100, 2: 250, 3: 500, 4: 750, 5: 1500, 6: 2250, 7: 3000, 8: 3000 };
            const settingsSvc = require('./settingsService');
            let ghlSmsLevel = parseInt(await settingsSvc.getSetting('ghl_sms_level') || '2', 10);

            // Auto-promote: check if we sent enough yesterday to unlock next level
            const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
            const [yesterdaySent] = await sequelize.query(
              "SELECT COUNT(*) as cnt FROM communication_logs WHERE channel = 'sms' AND direction = 'outbound' AND created_at::date = :yesterday",
              { replacements: { yesterday: yesterdayStr }, type: QueryTypes.SELECT },
            ) as any[];
            const yesterdayCount = parseInt(yesterdaySent?.cnt || '0', 10);
            const currentLimit = SMS_LIMITS[ghlSmsLevel] || 250;
            if (yesterdayCount >= currentLimit && ghlSmsLevel < 8) {
              ghlSmsLevel++;
              await settingsSvc.setSetting('ghl_sms_level', String(ghlSmsLevel));
              console.log(`[Scheduler] GHL SMS auto-promoted to Level ${ghlSmsLevel} (${SMS_LIMITS[ghlSmsLevel]}/day) — sent ${yesterdayCount} yesterday`);
            }

            const smsLimit = SMS_LIMITS[ghlSmsLevel] || 250;
            const todayDateStr = new Date().toISOString().slice(0, 10);
            const [smsSentToday] = await sequelize.query(
              "SELECT COUNT(*) as cnt FROM communication_logs WHERE channel = 'sms' AND direction = 'outbound' AND created_at::date = :today",
              { replacements: { today: todayDateStr }, type: QueryTypes.SELECT },
            ) as any[];
            const sentCount = parseInt(smsSentToday?.cnt || '0', 10);
            if (sentCount >= smsLimit) {
              console.log(`[Scheduler] SMS daily ramp cap reached (${sentCount}/${smsLimit}, GHL level ${ghlSmsLevel})`);
              await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
              break;
            }

            // Ensure body is populated before sending
            await action.reload();
            if (!action.body || action.body.trim().length === 0) {
              console.warn(`[Scheduler] SMS action ${action.id} has no body after AI generation — skipping`);
              await action.update({ status: 'pending', processing_started_at: null, processor_id: null } as any);
              break;
            }

            console.log(`[Scheduler] SMS action ${action.id} sending (body: ${action.body?.length} chars, level ${ghlSmsLevel}, ${sentCount}/${smsLimit})`);
            await processSmsAction(action);
          } catch (smsErr: any) {
            console.error(`[Scheduler] SMS processing error for ${action.id}: ${smsErr.message}`);
            await action.update({ status: 'failed', metadata: { ...(action.metadata || {}), error: smsErr.message } } as any);
          }
          break;
        default:
          console.warn(`[Scheduler] Unknown channel: ${channel} for action ${action.id}`);
          await action.update({ status: 'failed' } as any);
      }

      // Event-driven sequencing: schedule the next step after successful send
      try {
        await action.reload();
        if (action.status === 'sent') {
          const { scheduleNextStep } = require('./sequenceService');
          const nextAction = await scheduleNextStep(action);
          if (nextAction) {
            console.log(`[Scheduler] Next step ${nextAction.step_index} (${nextAction.channel}) for lead ${action.lead_id} at ${nextAction.scheduled_for}`);
          }
        }
      } catch (err: any) {
        console.error(`[Scheduler] Failed to schedule next step for action ${action.id}:`, err.message);
        // Track failure in settings for health monitor visibility
        try {
          const { getSetting, setSetting } = require('./settingsService');
          const count = parseInt(await getSetting('schedule_next_step_failures') || '0', 10);
          await setSetting('schedule_next_step_failures', String(count + 1));
        } catch { /* non-blocking */ }
      }

      campaignProcessed[campaignId]++;

      // Base delay between ALL actions (prevents API call stacking across campaigns)
      await new Promise((r) => setTimeout(r, 5000));

      // Additional per-campaign pacing delay
      const delayMs = (campaignSettings.delay_between_sends || 0) * 1000;
      if (delayMs > 5000 && delayMs <= 180000) {
        await new Promise((r) => setTimeout(r, delayMs));
      }

      // OH1m: voice-only dial spacing (voice_dial_spacing_seconds), after a call that went out.
      const voicePause = voicePauseMs(channel, campaignSettings, action as any, 5000 + (delayMs > 5000 && delayMs <= 180000 ? delayMs : 0));
      if (voicePause > 0) {
        await new Promise((r) => setTimeout(r, voicePause));
      }
    } catch (error: any) {
      // Stop guard R2: a kill-switch block is never a retry, a fallback or a failure. The row and
      // the rest of the batch go back to pending untouched; the next pass holds them.
      if (isAutomatedSendBlocked(error)) {
        await releaseBatchForStop(processorId, error.cause_code);
        break;
      }
      console.error(`[Scheduler] Failed to process action ${action.id} (${channel}):`, error.message);

      const newAttempts = (action.attempts_made || 0) + 1;
      const maxAttempts = action.max_attempts || 2;

      if (newAttempts < maxAttempts) {
        // Retry: reset to pending, reschedule 30 minutes later
        const retryAt = new Date(Date.now() + 30 * 60 * 1000);
        await action.update({
          status: 'pending',
          attempts_made: newAttempts,
          scheduled_for: retryAt,
          processing_started_at: null,
          processor_id: null,
        } as any);
        console.log(`[Scheduler] Retry ${newAttempts}/${maxAttempts} for action ${action.id}, next at ${retryAt.toISOString()}`);
      } else if (action.fallback_channel) {
        await handleFallback(action);
      } else {
        await action.update({ status: 'failed', attempts_made: newAttempts, processing_started_at: null, processor_id: null } as any);
        await logActivity({
          lead_id: action.lead_id,
          type: 'system',
          subject: `Sequence ${channel} failed: ${action.subject}`,
          metadata: { scheduled_email_id: action.id, channel, error: error.message },
        });
      }
    }
  }

  // Update scheduler heartbeat for liveness monitoring
  try {
    const { setSetting } = require('./settingsService');
    await setSetting('scheduler_heartbeat', new Date().toISOString());
  } catch { /* heartbeat write failure is non-blocking */ }
}

/**
 * Recover stale actions stuck in 'processing' for more than 10 minutes.
 *
 * Delegates to `scheduling/claimLease`, which consumes an attempt per recovery. Resetting to
 * 'pending' without consuming one let a row that hung every time recycle forever, because
 * `attempts_made` moves only when a run finishes.
 */
async function recoverStaleActions(): Promise<number> {
  const outcome = await recoverStaleActionsLeased();
  if (outcome.requeued > 0 || outcome.exhausted > 0) {
    // L7.3. NAME THE REASON, AND KEEP THE TWO OUTCOMES APART.
    //
    // The previous line logged counts plus one merged id list. Its own comment said the ids were
    // there because "the first question asked when a lead reports a duplicate" is which rows were
    // recycled - and a merged list cannot answer that, because a recycled row and a killed row
    // looked identical in it.
    //
    // It also never said WHY. "Recovered 3 stale actions" describes what happened to the rows and
    // leaves the cause to be guessed. The cause is specific and worth recording: nothing renewed
    // the lease on these rows for longer than STALE_AFTER_MS, so their owner is presumed dead.
    // `error_class` is `LeaseExpired` rather than a bare Error, because a recovery nobody can
    // classify afterwards cannot be counted, and this repo's own rule is that a generic Error is
    // not an acceptable classification.
    //
    // Two lines rather than one, because requeue and exhaustion are different events: a requeue
    // will be tried again, an exhaustion is terminal and someone has to look at it.
    // The lines themselves are built by `recoveryLogLines`, a pure function next to the recovery
    // it describes, so what gets logged is testable without standing up a scheduler.
    for (const line of recoveryLogLines(outcome)) {
      console.log('[Scheduler] recovery', JSON.stringify(line));
    }
  }
  return outcome.requeued + outcome.exhausted;
}

/**
 * Self-heal stranded sends. A send can leave its row stuck in 'pending' when the process
 * restarts between "email left Mandrill / comm-log written" and "row marked sent". Such rows
 * sit unfetchable (attempts_made >= max_attempts) and clog the queue forever, so the fetch
 * starves on real work. If a matching OUTBOUND communication_log exists (same lead + campaign
 * + subject, logged after the row was created), the email DID go out, so flip the row to
 * 'sent' (dated from the comm-log) rather than risk a duplicate re-send. Idempotent and cheap:
 * affects ~0 rows in steady state. The created_at guard prevents a re-enrolled row (whose
 * matching comm-log predates it) from being wrongly suppressed.
 */
async function reconcileStrandedSends(): Promise<number> {
  try {
    const [, meta] = await sequelize.query(`
      UPDATE scheduled_emails se
      SET status = 'sent',
          sent_at = COALESCE(se.sent_at, (
            SELECT MAX(cl.created_at) FROM communication_logs cl
            WHERE cl.lead_id = se.lead_id AND cl.campaign_id = se.campaign_id
              AND cl.direction = 'outbound' AND cl.subject = se.subject)),
          metadata = COALESCE(se.metadata, '{}'::jsonb)
            || jsonb_build_object('reconciled_stranded', true, 'reconciled_at', NOW())
      WHERE se.status = 'pending'
        AND se.channel = 'email'
        AND EXISTS (
          SELECT 1 FROM communication_logs cl
          WHERE cl.lead_id = se.lead_id AND cl.campaign_id = se.campaign_id
            AND cl.direction = 'outbound' AND cl.subject = se.subject
            AND cl.created_at >= se.created_at)
    `);
    const n = (meta as any)?.rowCount ?? 0;
    if (n > 0) console.log(`[Scheduler] Reconciled ${n} stranded send(s) (already emailed, stuck pending) -> sent`);
    return n;
  } catch (err: any) {
    console.error('[Scheduler] Stranded-send reconciliation failed (non-blocking):', err.message);
    return 0;
  }
}

async function processEmailAction(action: InstanceType<typeof ScheduledEmail>): Promise<void> {
  const mailer = getTransporter();
  if (!mailer) {
    console.warn('[Scheduler] SMTP not configured. Skipping email.');
    return;
  }

  // Resolve per-campaign sender email and inject tracking
  let senderEmail = env.emailFrom;
  let senderName = 'Colaberry Enterprise AI';
  // Clean up AI-generated URLs: strip trailing punctuation from colaberry URLs.
  // The AI often writes "visit https://enterprise.colaberry.ai/pilot/zero-risk."
  // which puts the period inside the URL, breaking the link.
  let emailBody = (action.body || '')
    // Fix URLs inside href attributes
    .replace(/href="(https?:\/\/[^"]*colaberry\.ai[^"]*?)[.,;:!?)]+"/gi, 'href="$1"')
    // Fix bare URLs (not inside href) — strip trailing punctuation
    .replace(/(https?:\/\/(?:enterprise|advisor)\.colaberry\.ai\/[^\s"<>]*?)[.,;:!?)]+(?=[\s<"']|$)/gi, '$1');
  let campaignType = '';

  let senderProfileId: string | null = null;
  // AL1: Ali's own signature already appended (no second signature), and the campaign asked for no PS line.
  let aliSigned = false;
  let hidePs = false;
  // Enterprise cold profile: replies go to the inbound reply domain (logged, series stopped,
  // forwarded to Ali as only their words) instead of straight to ali@ like Ali Personal Outreach.
  let enterpriseCold = false;
  let campaignTenantId: string | null = null;
  let campaignBrandId: string | null = null;

  if (action.campaign_id) {
    const campaign = await Campaign.findByPk(action.campaign_id, {
      attributes: ['channel', 'type', 'settings', 'tenant_id', 'brand_id', 'sender_profile_id'],
    });
    if (campaign) {
      campaignType = campaign.type || '';
      // Auto-inject campaign tracking into all site links
      emailBody = injectCampaignTracking(
        emailBody,
        action.campaign_id,
        campaign.channel || 'email',
        campaignType || 'campaign',
        action.lead_id,
      );
      const settings = (campaign as any).settings || {};
      campaignTenantId = (campaign as any).tenant_id || null;
      campaignBrandId = (campaign as any).brand_id || null;

      // Sender resolution, ecosystem-aware.
      //
      // Prefers the campaign's approved sender profile, then the brand default, then
      // the legacy `settings.sender_email` this line used to read directly, then the
      // module default. Every fallback past the first logs a deprecation so the removal
      // project has usage data rather than a guess.
      //
      // Wrapped and non-fatal on purpose: a resolver fault must degrade to today's
      // behaviour, never stop a campaign that has been sending fine for a year. The
      // ONE exception is a cross-brand sender profile, which is re-thrown below —
      // sending CPN mail over the AI Flotation envelope is a forgery, and falling back
      // silently would produce exactly that.
      try {
        const { resolveCampaignSender, assertCanSendLive, SenderBrandMismatchError } =
          require('../modules/communications/senderProfileService');
        const resolved = await resolveCampaignSender({
          campaignId: action.campaign_id,
          tenantId: campaignTenantId,
          brandId: campaignBrandId,
          senderProfileId: (campaign as any).sender_profile_id || null,
          settings,
        });
        senderEmail = resolved.fromEmail;
        senderName = resolved.fromName;
        senderProfileId = resolved.profileId;

        // Preflight gates ecosystem-brand sends only. Applying it to the existing
        // Colaberry pipeline would stop today's mail dead: those campaigns have no
        // sender profile and no verified BrandDomain row yet, so every one of them
        // would fail a check that describes a state they were never migrated into.
        // A campaign that HAS been given a profile has opted into the stricter path.
        if (resolved.profileId) {
          await assertCanSendLive(resolved);
        }
      } catch (err: any) {
        if (err?.name === 'SenderBrandMismatchError' || err?.name === 'SenderPreflightError') {
          throw err;
        }
        console.warn(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            level: 'warn',
            service: 'scheduler',
            event: 'sender_resolution_degraded',
            outcome: 'partial',
            context: { campaign_id: action.campaign_id, message: err?.message },
          }),
        );
        if (settings.sender_email) senderEmail = settings.sender_email;
        if (settings.sender_name) senderName = settings.sender_name;
      }

      // Append Ali's signature for executive_outreach campaigns
      hidePs = settings.hide_ps === true;
      enterpriseCold = settings.prompt_profile === 'enterprise_cold';
      if (settings.ali_signature && campaignType === 'executive_outreach') {
        const { ALI_SIGNATURE } = require('./aliPersonalOutreachService');
        emailBody = `${emailBody}${ALI_SIGNATURE}`;
        aliSigned = true;
      }
    }
  }

  // Build metadata for Mandrill headers
  const mcMetadata: Record<string, any> = { scheduled_email_id: action.id };
  if (campaignType === 'executive_outreach') {
    mcMetadata.trigger = 'ali_personal_outreach';
    mcMetadata.lead_id = action.lead_id;
  }
  // Ecosystem context, so a delivery event coming back from the provider can be mapped
  // to a brand instead of arriving as a bare message id. Only added when the campaign
  // actually carries tenancy: existing keys are untouched, so messages already in
  // flight with the old metadata shape keep resolving in the webhook exactly as before.
  if (campaignTenantId) mcMetadata.tenant_id = campaignTenantId;
  if (campaignBrandId) mcMetadata.brand_id = campaignBrandId;
  if (senderProfileId) mcMetadata.sender_profile_id = senderProfileId;

  // The sequence step content appends its own CAN-SPAM line; strip it so the single legal
  // footer rendered by the wrapper is not duplicated.
  emailBody = emailBody.replace(/<p[^>]*>[^<]*Reply STOP[^<]*<\/p>/gi, '');

  // Signed one-click unsubscribe URL (RFC 8058). Bound to this lead + its email so it
  // can be honored automatically without a human sweeping the inbox. Only built when we
  // have both a lead id and recipient address; otherwise we fall back to the mailto below.
  const unsubscribeUrl = (action.lead_id && action.to_email)
    ? buildUnsubscribeUrl(action.lead_id, action.to_email)
    : '';

  // Executive outreach: minimal wrapper (personal email feel, no corporate footer)
  let html = campaignType === 'executive_outreach'
    ? wrapPersonalEmailHtml(emailBody, { campaignId: action.campaign_id, campaignType, leadId: action.lead_id, unsubscribeUrl, hidePs })
    : wrapEmailHtml(emailBody, { campaignId: action.campaign_id, campaignType, leadId: action.lead_id, senderName, senderEmail, unsubscribeUrl });

  // Deterministic validator for Ali personal emails — ensure no corporate artifacts
  if (campaignType === 'executive_outreach') {
    html = html
      .replace(/<p[^>]*>\s*Best,?\s*<\/p>/gi, '')
      .replace(/<p[^>]*>\s*Warm regards,?\s*<\/p>/gi, '')
      .replace(/<p[^>]*>\s*Sincerely,?\s*<\/p>/gi, '')
      .replace(/<p[^>]*>\s*Best regards,?\s*<\/p>/gi, '')
      .replace(/<p[^>]*>\s*The Colaberry[^<]*<\/p>/gi, '')
      .replace(/<p[^>]*>\s*Colaberry Enterprise[^<]*Team\s*<\/p>/gi, '')
      .replace(/Colaberry Enterprise AI Division[^<]*/gi, '')
      .replace(/AI Leadership \| Architecture \| Implementation \| Advisory/gi, '')
      .replace(/If you no longer wish to receive[^<]*/gi, '')
      .replace(/click here to opt out/gi, '')
      .replace(/<p>\s*<\/p>/g, '');
  }

  // cold_outbound gets its clean signature from wrapEmailHtml. Executive-outreach uses the
  // minimal personal wrapper, so append the same clean signature here (after the strip) so
  // those personal emails also carry the company name + website. No duplication: only one
  // path runs per send.
  // AL1: a campaign that carries Ali's own signature (settings.ali_signature) gets only that one;
  // the short table below would sign the email twice.
  if (campaignType === 'executive_outreach' && !aliSigned) {
    const sig = `
  <table cellpadding="0" cellspacing="0" border="0" style="margin-top:26px;border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;">
    <tr><td style="border-left:3px solid #1a365d;padding-left:14px;">
      <div style="font-weight:700;font-size:16px;color:#1a365d;">${senderName}</div>
      <div style="font-size:14px;color:#718096;">Colaberry Inc.</div>
      <div style="font-size:14px;margin-top:6px;"><a href="https://enterprise.colaberry.ai" style="color:#2b6cb0;text-decoration:none;">enterprise.colaberry.ai</a> &nbsp;&middot;&nbsp; <a href="mailto:${senderEmail}" style="color:#2b6cb0;text-decoration:none;">${senderEmail}</a></div>
    </td></tr>
  </table>`;
    html = html.includes('</body>') ? html.replace('</body>', `${sig}\n</body>`) : `${html}${sig}`;
  }

  // Reply-To: use reply subdomain so Mandrill catches inbound replies
  // For Ali personal outreach, reply goes to ali@colaberry.com directly (he handles personally)
  // Per-recipient journey token, minted HERE and not earlier. Sequence bodies are
  // rendered at enrollment and stored on ScheduledEmail, then sent days or weeks later;
  // a `jx` lives 30 minutes, so a token minted at render time would be expired before
  // the mail left the queue. Same reason, same place, as the signed unsubscribe URL
  // above. Only hostnames registered in brand_domains are touched - see
  // journeyLinkRewriter for why that allowlist is the security property.
  html = await rewriteLinksWithJourneyToken(html, {
    leadId: action.lead_id ?? null,
    campaignId: action.campaign_id ?? null,
  });

  const replyDomain = env.mandrillInboundDomain || 'reply.colaberry.ai'; // was .com, a domain Mandrill never receives (agent comms 2026-11-22)
  const replyToAddr = campaignType === 'executive_outreach' && !enterpriseCold
    ? 'ali@colaberry.com'
    : senderEmail.replace(/@[^@]+$/, '@' + replyDomain);
  const mailOptions: any = {
    from: `"${senderName}" <${senderEmail}>`,
    replyTo: `"${senderName}" <${replyToAddr}>`,
    to: action.to_email,
    subject: action.subject,
    html,
    text: stripHtml(html),
    headers: {
      'X-MC-Metadata': JSON.stringify(mcMetadata),
      // Force Mandrill open + click tracking on every send. The account-level
      // default has open-tracking OFF (verified empirically 2026-06-23), so without
      // this header no open pixel is injected and opens never reach the webhook —
      // the War Room shows zero engagement even when emails are opened. Clicks are
      // wrapped by account default, but we set clicks_all explicitly for determinism.
      'X-MC-Track': 'opens,clicks_all',
      // RFC 8058 one-click unsubscribe: when we have a signed link, advertise the
      // https endpoint first (Gmail/Apple honor this button and POST to it directly),
      // keeping the mailto as a fallback for older clients. Without a link (no lead
      // id) we degrade to the mailto-only header, which the Inbox COS scanner sweeps.
      ...(unsubscribeUrl
        ? {
            'List-Unsubscribe': `<${unsubscribeUrl}>, <mailto:${senderEmail}?subject=unsubscribe>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          }
        : {
            'List-Unsubscribe': `<mailto:${senderEmail}?subject=unsubscribe>`,
          }),
      'X-MC-Tags': action.campaign_id ? `campaign-sequence,${mcMetadata.trigger || 'campaign'}` : 'campaign-sequence',
    },
  };

  const info = await mailer.sendMail(mailOptions);

  console.log(`[Scheduler] Email sent to: ${action.to_email} from: ${senderEmail} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);

  await action.update({
    status: 'sent',
    sent_at: new Date(),
    attempts_made: (action.attempts_made || 0) + 1,
    body: html,
  } as any);

  await logActivity({
    lead_id: action.lead_id,
    type: 'email_sent',
    subject: `Sequence email sent: ${action.subject}`,
    metadata: {
      scheduled_email_id: action.id,
      channel: 'email',
      step_index: action.step_index,
      ai_generated: action.ai_generated || false,
    },
  });

  // OH1l: GHL mirror note (setting ghl_mirror_enabled, default off). Fire-and-forget.
  mirrorToGhlInBackground({ event: 'email_sent', leadId: action.lead_id, subject: action.subject, body: html });

  // Record interaction outcome for ICP intelligence
  await recordActionOutcome(action, 'sent');

  // Unified communication log
  logCommunication({
    lead_id: action.lead_id,
    campaign_id: action.campaign_id || null,
    channel: 'email',
    delivery_mode: 'live',
    status: 'sent',
    to_address: action.to_email,
    from_address: senderEmail,
    subject: action.subject,
    body: action.body,
    provider: 'mandrill',
    provider_message_id: info.messageId,
    provider_response: { accepted: info.accepted, rejected: info.rejected },
    metadata: {
      scheduled_email_id: action.id,
      step_index: action.step_index,
      ai_generated: action.ai_generated || false,
      ...(mcMetadata.trigger ? { trigger: mcMetadata.trigger } : {}),
    },
  }).catch((err) => console.warn('[Scheduler] Comm log failed:', err.message));

  console.log(`[Scheduler] Email sent to ${action.to_email}: ${action.subject} (AI: ${action.ai_generated || false})`);

  // Auto-advance pipeline: new_lead → contacted
  advancePipelineStage(action.lead_id, 'contacted', `campaign_email_sent:${action.id}`).catch(
    (err) => console.error('[Scheduler] Pipeline advance failed:', err.message)
  );
}

async function processVoiceAction(action: InstanceType<typeof ScheduledEmail>): Promise<void> {
  // OH1m: a countdown call while voice is off is CANCELLED (reason voice_disabled), not
  // marked sent: "sent" would claim a call that never happened.
  if (!env.enableVoiceCalls && action.metadata?.event_countdown) {
    console.log(`[Scheduler] Voice calls disabled. Cancelling countdown call ${action.id} (voice_disabled).`);
    await cancelScheduledMessage(action, 'voice_disabled');
    return;
  }
  if (!env.enableVoiceCalls) {
    console.log('[Scheduler] Voice calls disabled. Marking as skipped.');
    await action.update({
      status: 'sent',
      sent_at: new Date(),
      attempts_made: (action.attempts_made || 0) + 1,
      metadata: { ...(action.metadata || {}), skipped: true, reason: 'voice_disabled' },
    } as any);
    return;
  }

  const phone = action.to_phone;
  if (!phone) {
    console.warn(`[Scheduler] No phone for voice action ${action.id}. Trying fallback.`);
    if (action.fallback_channel) {
      await handleFallback(action);
    } else {
      await action.update({
        status: 'sent',
        sent_at: new Date(),
        attempts_made: (action.attempts_made || 0) + 1,
        metadata: { ...(action.metadata || {}), skipped: true, reason: 'no_phone' },
      } as any);
    }
    return;
  }

  const lead = await Lead.findByPk(action.lead_id);
  const name = lead?.name || 'there';
  // OH1m: a countdown call goes to our own Open House agent ('open_house'), never another.
  const callType = voiceCallTypeForAction(action as any);

  // Use AI-generated body as the voice prompt if AI generated, otherwise use stored voice_prompt template
  let prompt: string | undefined;

  // OH1: an Open House countdown call. Maya's agent gets a BRIEF built at dial time for
  // THIS person: the purpose, everything we know about them, the event and our history
  // with them, then it runs the conversation. Nothing to sell: no cohort, seats or price.
  const countdownCall = !!action.metadata?.event_countdown;
  if (countdownCall) {
    const { countdownCallBrief } = await import('./openHouseCountdown');
    const { gatherCallFacts } = await import('./openHouseCountdownContext');
    const facts = lead?.email ? await gatherCallFacts(lead.email, action.lead_id).catch(() => null) : null;
    const history = await buildConversationHistory(action.lead_id).catch(() => '');
    // OH1g: the one memory is the call's history; the activity-log history stays the fallback.
    const memory = await mayaMemoryBlock({ leadId: action.lead_id }, { limit: 15, maxChars: 2500 });
    const first = (lead?.name || '').trim().split(/\s+/)[0] || '';
    prompt = countdownCallBrief({
      firstName: first && !first.includes('@') ? first : null,
      event: { title: String(action.metadata?.event_title || 'Colaberry Open House'), when_label: String(action.metadata?.event_when || '') },
      facts,
      history,
      memory,
    });
  } else if (action.ai_generated && action.body) {
    // AI already generated the voice prompt instructions
    prompt = action.body;
  } else {
    // Fallback: hydrate legacy voice_prompt template
    const conversationHistory = await buildConversationHistory(action.lead_id);
    const nextCohort = await getNextCohort();
    const voicePrompt = action.metadata?.voice_prompt as string | undefined;

    if (voicePrompt) {
      prompt = voicePrompt
        .replace(/\{\{name\}\}/g, name)
        .replace(/\{\{company\}\}/g, lead?.company || 'your organization')
        .replace(/\{\{title\}\}/g, lead?.title || '')
        .replace(/\{\{cohort_name\}\}/g, nextCohort?.name || 'our next cohort')
        .replace(/\{\{cohort_start\}\}/g, nextCohort?.start_date || 'soon')
        .replace(/\{\{seats_remaining\}\}/g, String(nextCohort?.seats_remaining ?? 'limited'))
        .replace(/\{\{conversation_history\}\}/g, conversationHistory)
        .replace(/\{\{referred_by\}\}/g, (lead as any)?.alumni_context?.referred_by_name || '');
    }
  }

  const nextCohort = countdownCall ? null : await getNextCohort();
  const conversationHistory = await buildConversationHistory(action.lead_id);

  const context = countdownCall ? {
    lead_name: name,
    lead_email: lead?.email || undefined,
    conversation_history: conversationHistory,
    step_goal: 'Help them and make them feel expected at the Open House. Do not sell.',
  } : {
    lead_name: name,
    lead_company: lead?.company || undefined,
    lead_title: lead?.title || undefined,
    lead_email: lead?.email || undefined,
    lead_score: lead?.lead_score || undefined,
    lead_interest: lead?.interest_area || undefined,
    cohort_name: nextCohort?.name || undefined,
    cohort_start_date: nextCohort?.start_date || undefined,
    cohort_seats_remaining: nextCohort?.seats_remaining,
    conversation_history: conversationHistory,
    step_goal: action.metadata?.step_goal as string || undefined,
  };

  // Stop guard R2 (D25): checked BEFORE triggerVoiceCall, whose own lenient kill-switch skip
  // returns success and would be recorded as 'sent' below.
  await assertAutomatedSendAllowed('campaign_queue_voice');
  const result = await triggerVoiceCall({ name, phone, callType, prompt, context });

  if (result.success) {
    await action.update({
      status: 'sent',
      sent_at: new Date(),
      attempts_made: (action.attempts_made || 0) + 1,
      metadata: {
        ...(action.metadata || {}),
        synthflow_response: result.data,
        prompt_sent: !!prompt,
        ai_generated: action.ai_generated || false,
      },
    } as any);

    await logActivity({
      lead_id: action.lead_id,
      type: 'call',
      subject: `Sequence voice call initiated: ${action.subject}`,
      metadata: {
        scheduled_email_id: action.id,
        channel: 'voice',
        step_index: action.step_index,
        call_data: result.data,
        cohort: nextCohort?.name,
        ai_generated: action.ai_generated || false,
      },
    });

    // Record interaction outcome for ICP intelligence
    await recordActionOutcome(action, 'sent', { voice_call: true });

    // Unified communication log
    logCommunication({
      lead_id: action.lead_id,
      campaign_id: action.campaign_id || null,
      channel: 'voice',
      delivery_mode: 'live',
      status: 'sent',
      to_address: phone,
      subject: action.subject,
      body: prompt || null,
      provider: 'synthflow',
      provider_message_id: result.data?.call_id || result.data?.id || null,
      provider_response: result.data,
      // event_countdown tells the Synthflow webhook not to send its sales follow-up text.
      metadata: { scheduled_email_id: action.id, step_index: action.step_index, ai_generated: action.ai_generated || false, ...(countdownCall ? { event_countdown: true } : {}) },
    }).catch((err) => console.warn('[Scheduler] Comm log failed:', err.message));

    console.log(`[Scheduler] Voice call initiated for ${phone}: ${action.subject} (AI: ${action.ai_generated || false})`);

    // Auto-advance pipeline: new_lead → contacted
    advancePipelineStage(action.lead_id, 'contacted', `campaign_voice_sent:${action.id}`).catch(
      (err) => console.error('[Scheduler] Pipeline advance failed:', err.message)
    );
  } else {
    // OH1m: keep Synthflow's status and raw body on the step, so a refused dial says why.
    await action.update({
      metadata: { ...(action.metadata || {}), last_dial_error: dialFailureRecord(result) },
    } as any).catch((err: any) => console.warn('[Scheduler] Could not record dial error:', err.message));
    throw new Error(result.error || 'Voice call failed');
  }
}

/** Test seam (OH1m): the voice step handler, exercised with its dependencies mocked. */
export { processVoiceAction as __processVoiceActionForTests };
export { processScheduledActions as __processScheduledActionsForTests };

async function processSmsAction(action: InstanceType<typeof ScheduledEmail>): Promise<void> {
  const phone = action.to_phone;
  if (!phone) {
    console.warn(`[Scheduler] No phone for SMS action ${action.id}. Trying fallback.`);
    if (action.fallback_channel) {
      await handleFallback(action);
    } else {
      await action.update({
        status: 'sent',
        sent_at: new Date(),
        attempts_made: (action.attempts_made || 0) + 1,
        metadata: { ...(action.metadata || {}), skipped: true, reason: 'no_phone' },
      } as any);
    }
    return;
  }

  // Send SMS via GHL — sync lead to GHL first if no contact ID
  const ghlEnabled = await getSetting('ghl_enabled');
  const lead = await Lead.findByPk(action.lead_id);
  let ghlContactId = lead?.ghl_contact_id || null;

  if (ghlEnabled && lead && !ghlContactId) {
    try {
      const syncResult = await syncLeadToGhl(lead, 'campaign_sms', false, true);
      ghlContactId = syncResult.contactId;
    } catch (syncErr: any) {
      console.warn(`[Scheduler] GHL sync failed for lead ${action.lead_id}: ${syncErr.message}`);
    }
  }

  if (ghlEnabled && ghlContactId) {
    // OH1p: write the text to the sub-account the contact was synced into (open house leads
    // live in the School account). Unroutable means we do not know where the contact is: fail.
    // OH1r: and to the field that account's send-SMS workflow watches.
    const { ghlSmsTargetForSource } = await import('./leads/ghlAccountRouting');
    const target = await ghlSmsTargetForSource(lead?.source);
    if (!target) throw new Error(`GHL SMS not sent: no usable GHL account or text field for lead source "${lead?.source || ''}"`);
    const credential = target.credential;
    const result = await sendSmsViaGhl(ghlContactId, action.body || '', credential, target.smsField);
    if (!result.success) {
      console.warn(`[Scheduler] GHL SMS failed for lead ${action.lead_id}: ${result.error}`);
      // OH1: a text GHL never received was being recorded as sent. Throw, so the
      // scheduler's retry/fail path records the truth.
      throw new Error(`GHL SMS field update failed: ${result.error || 'unknown error'}`);
    }
    await addContactNote(
      ghlContactId,
      `📱 SMS Sent: ${action.subject || 'Campaign message'}\n${(action.body || '').substring(0, 500)}`,
      credential,
    ).catch(() => {});
    console.log(`[Scheduler] SMS sent via GHL for lead ${action.lead_id}: ${action.subject}`);
  } else if (ghlEnabled) {
    // OH1p: GHL is on but this lead has no contact there, so no text went out. This was being
    // recorded as sent.
    throw new Error(`GHL SMS not sent: lead ${action.lead_id} has no GHL contact`);
  } else {
    console.log(`[Scheduler] SMS to ${phone}: ${action.body?.substring(0, 160)} (GHL disabled or sync failed)`);
  }

  await action.update({
    status: 'sent',
    sent_at: new Date(),
    attempts_made: (action.attempts_made || 0) + 1,
    metadata: { ...(action.metadata || {}), ghl_sent: !!(ghlEnabled && ghlContactId), ai_generated: action.ai_generated || false },
  } as any);

  await logActivity({
    lead_id: action.lead_id,
    type: 'sms',
    subject: `Sequence SMS queued: ${action.subject}`,
    metadata: {
      scheduled_email_id: action.id,
      channel: 'sms',
      step_index: action.step_index,
      phone,
      ai_generated: action.ai_generated || false,
    },
  });

  // Record interaction outcome for ICP intelligence
  await recordActionOutcome(action, 'sent', { sms: true });

  // Unified communication log
  logCommunication({
    lead_id: action.lead_id,
    campaign_id: action.campaign_id || null,
    channel: 'sms',
    delivery_mode: (ghlEnabled && ghlContactId) ? 'live' : 'simulated',
    status: 'sent',
    to_address: phone,
    body: action.body || null,
    provider: 'ghl',
    provider_response: { ghl_sent: !!(ghlEnabled && lead?.ghl_contact_id) },
    metadata: { scheduled_email_id: action.id, step_index: action.step_index, ai_generated: action.ai_generated || false },
  }).catch((err) => console.warn('[Scheduler] Comm log failed:', err.message));

  console.log(`[Scheduler] SMS action processed for ${phone}: ${action.subject} (AI: ${action.ai_generated || false})`);

  // Auto-advance pipeline: new_lead → contacted
  advancePipelineStage(action.lead_id, 'contacted', `campaign_sms_sent:${action.id}`).catch(
    (err) => console.error('[Scheduler] Pipeline advance failed:', err.message)
  );
}

async function handleFallback(action: InstanceType<typeof ScheduledEmail>): Promise<void> {
  const fallback = action.fallback_channel as CampaignChannel;
  console.log(`[Scheduler] Falling back from ${action.channel} to ${fallback} for action ${action.id}`);

  await ScheduledEmail.create({
    lead_id: action.lead_id,
    sequence_id: action.sequence_id,
    campaign_id: action.campaign_id || null,
    step_index: action.step_index,
    channel: fallback,
    subject: action.subject,
    body: action.body,
    to_email: action.to_email,
    to_phone: action.to_phone,
    voice_agent_type: fallback === 'voice' ? (action.voice_agent_type || 'interest') : undefined,
    max_attempts: 1,
    attempts_made: 0,
    fallback_channel: null,
    scheduled_for: new Date(Date.now() + 5 * 60 * 1000),
    status: 'pending',
    ai_instructions: action.ai_instructions || null,
    metadata: {
      ...(action.metadata || {}),
      fallback_from: action.channel,
      original_action_id: action.id,
    },
  } as any);

  await action.update({
    status: 'failed',
    attempts_made: (action.attempts_made || 0) + 1,
    metadata: { ...(action.metadata || {}), fallback_created: fallback },
  } as any);

  await logActivity({
    lead_id: action.lead_id,
    type: 'system',
    subject: `Channel fallback: ${action.channel} → ${fallback}`,
    metadata: { scheduled_email_id: action.id, from_channel: action.channel, to_channel: fallback },
  });
}

/**
 * Auto-inject campaign tracking params into all site links in email HTML.
 * Any href pointing to enterprise.colaberry.ai gets utm_source, utm_medium,
 * utm_campaign, and cid appended — so every click is attributed automatically.
 */
function injectCampaignTracking(
  html: string,
  campaignId: string,
  channel: string,
  campaignType: string,
  leadId?: number,
): string {
  const SITE_PATTERN = /href="(https?:\/\/(enterprise|advisor)\.colaberry\.ai[^"]*)"/gi;

  return html.replace(SITE_PATTERN, (_match, rawUrl: string) => {
    try {
      const url = new URL(rawUrl);
      // Don't overwrite if already has cid (manually set tracking link)
      if (url.searchParams.has('cid')) return `href="${rawUrl}"`;

      url.searchParams.set('utm_source', channel || 'email');
      url.searchParams.set('utm_medium', campaignType || 'campaign');
      url.searchParams.set('utm_campaign', campaignId);
      url.searchParams.set('cid', campaignId);
      if (leadId) url.searchParams.set('lid', String(leadId));
      return `href="${url.toString()}"`;
    } catch {
      return `href="${rawUrl}"`;
    }
  });
}

/** Minimal wrapper for personal emails — no corporate footer, no unsubscribe, looks like Gmail/Outlook */
export function wrapPersonalEmailHtml(body: string, tracking?: { campaignId?: string; campaignType?: string; leadId?: number; unsubscribeUrl?: string; hidePs?: boolean }): string {
  // Aggressively strip ANY team/company sign-offs the AI generates
  let cleaned = body
    // Strip "The Colaberry Enterprise AI team" and all variants (with or without HTML tags)
    .replace(/The Colaberry[^<\n]*(team|division|group)[^<\n]*/gi, '')
    .replace(/Colaberry Enterprise AI[^<\n]*(team|division)[^<\n]*/gi, '')
    // Strip common generic sign-offs that precede the team name
    .replace(/(Looking forward to connecting!?\s*)/gi, '')
    .replace(/(Best,?\s*\n?\s*$)/gim, '')
    .replace(/(Best regards,?\s*\n?\s*$)/gim, '')
    .replace(/(Warm regards,?\s*\n?\s*$)/gim, '')
    .replace(/(Sincerely,?\s*\n?\s*$)/gim, '')
    // Strip in HTML paragraph tags
    .replace(/<p>\s*(Best,?|Warm regards,?|Sincerely,?|Looking forward[^<]*)\s*<\/p>/gi, '')
    .replace(/<p>\s*The Colaberry[^<]*<\/p>/gi, '')
    .replace(/<p>\s*Colaberry Enterprise[^<]*<\/p>/gi, '')
    // Clean up empty paragraphs left behind
    .replace(/<p>\s*<\/p>/g, '')
    .replace(/\n{3,}/g, '\n\n');
  // Build tracked advisor URL for PS line
  const advisorParams: string[] = [];
  if (tracking?.campaignType) { advisorParams.push('utm_source=email', `utm_medium=${tracking.campaignType}`); }
  if (tracking?.campaignId) { advisorParams.push(`utm_campaign=${tracking.campaignId}`); }
  if (tracking?.leadId) { advisorParams.push(`lid=${tracking.leadId}`); }
  const advisorUrl = 'https://advisor.colaberry.ai/advisory/' + (advisorParams.length ? '?' + advisorParams.join('&') : '');

  // Subtle, single-line opt-out. Keeps the personal-email feel while satisfying the
  // "clear and conspicuous" opt-out requirement — a visible link, not just a header.
  const unsubLine = tracking?.unsubscribeUrl
    ? `<p style="font-size: 11px; color: #cbd5e0; margin-top: 14px;"><a href="${tracking.unsubscribeUrl}" style="color: #cbd5e0; text-decoration: underline;">Unsubscribe</a></p>`
    : '';

  // Gmail-style plain email: Arial 14px, #222 text, no special formatting
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
</head>
<body style="font-family: Arial, sans-serif; font-size: 14px; color: #222222; line-height: 1.5; margin: 0; padding: 0;">
  <div style="max-width: 600px; padding: 12px 0;">
    ${cleaned}
    ${tracking?.hidePs ? '' : `<p style="font-size: 12px; color: #a0aec0; margin-top: 16px;">PS - Curious what AI could look like at your company? <a href="${advisorUrl}" style="color: #3b82f6;">Try our 5-minute AI org designer</a></p>`}
    ${unsubLine}
  </div>
</body>
</html>
  `.trim();
}


/** Detect no-show strategy calls (2+ hours past scheduled time, still 'scheduled') */
async function detectNoShows(): Promise<void> {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);

  const noShows = await StrategyCall.findAll({
    where: {
      status: 'scheduled',
      scheduled_at: { [Op.lt]: twoHoursAgo },
    },
  });

  if (noShows.length === 0) return;

  console.log(`[Scheduler] Detected ${noShows.length} no-show strategy call(s)`);

  for (const call of noShows) {
    try {
      await call.update({ status: 'no_show' });
      console.log(`[Scheduler] Marked call ${call.id} as no_show (was scheduled for ${call.scheduled_at})`);

      if (call.lead_id) {
        // Auto-complete CampaignLead — the call has passed
        await CampaignLead.update(
          { status: 'completed', completed_at: new Date(), outcome: 'no_show' } as any,
          { where: { lead_id: call.lead_id, status: 'active' } }
        );

        // Cancel any pending nudge actions
        await cancelPrepNudge(call.lead_id);

        // Enroll in no-show recovery campaign
        await enrollInNoShowRecovery(call.lead_id);

        await logActivity({
          lead_id: call.lead_id,
          type: 'system',
          subject: 'Strategy call no-show detected',
          metadata: {
            strategy_call_id: call.id,
            scheduled_at: call.scheduled_at,
            action: 'enrolled_in_no_show_recovery',
          },
        });
      }
    } catch (err: any) {
      console.error(`[Scheduler] No-show processing failed for call ${call.id}:`, err.message);
    }
  }
}

// ─── Cold Outbound Phase Graduation ──────────────────────────────────────────
// Checks leads who completed a phase sequence and graduates them to the next phase
// based on engagement (opens/clicks). Leads with zero engagement are dropped.

async function checkPhaseGraduation(): Promise<void> {
  const { enrollLeadInSequence } = require('./sequenceService');

  // Phase transitions: Phase 1 → Phase 2, Phase 2 → Phase 3
  const transitions = [
    {
      from_type: 'cold_outbound',
      to_type: 'cold_outbound_phase2',
      label: 'Phase 1 → Phase 2',
      min_opens: 2,
      min_clicks: 1,
      operator: 'OR' as const,
    },
    {
      from_type: 'cold_outbound_phase2',
      to_type: 'cold_outbound_phase3',
      label: 'Phase 2 → Phase 3',
      min_opens: 1,
      min_clicks: 0,
      operator: 'OR' as const,
    },
  ];

  let totalGraduated = 0;
  let totalDropped = 0;

  for (const transition of transitions) {
    try {
      // Find the destination campaign
      const destCampaign = await Campaign.findOne({ where: { type: transition.to_type, status: 'active' } });
      if (!destCampaign) {
        console.log(`[PhaseGrad] No active campaign for ${transition.to_type} — skipping ${transition.label}`);
        continue;
      }

      // Find leads who completed the source phase (all steps sent, no pending actions)
      // and are not already enrolled in the destination campaign
      const [completedLeads] = await sequelize.query(`
        SELECT DISTINCT cl.lead_id, cl.campaign_id as source_campaign_id,
          COALESCE(opens.open_count, 0) as open_count,
          COALESCE(clicks.click_count, 0) as click_count
        FROM campaign_leads cl
        JOIN campaigns c ON c.id = cl.campaign_id
        WHERE c.type = :fromType
          AND cl.status = 'completed'
          -- Not already graduated to destination
          AND NOT EXISTS (
            SELECT 1 FROM campaign_leads cl2
            JOIN campaigns c2 ON c2.id = cl2.campaign_id
            WHERE cl2.lead_id = cl.lead_id AND c2.type = :toType
          )
          -- Completed within last 7 days (don't graduate ancient leads)
          AND cl.updated_at > NOW() - interval '7 days'
        -- Count opens for this lead in the source campaign
        LEFT JOIN LATERAL (
          SELECT COUNT(*) as open_count FROM interaction_outcomes io
          WHERE io.lead_id = cl.lead_id AND io.campaign_id = cl.campaign_id AND io.outcome = 'opened'
        ) opens ON true
        -- Count clicks for this lead in the source campaign
        LEFT JOIN LATERAL (
          SELECT COUNT(*) as click_count FROM interaction_outcomes io
          WHERE io.lead_id = cl.lead_id AND io.campaign_id = cl.campaign_id AND io.outcome = 'clicked'
        ) clicks ON true
        LIMIT 50
      `, {
        replacements: { fromType: transition.from_type, toType: transition.to_type },
        type: QueryTypes.SELECT,
      }) as any[];

      if (completedLeads.length === 0) continue;

      let graduated = 0;
      let dropped = 0;

      for (const lead of completedLeads) {
        const opens = parseInt(lead.open_count || '0', 10);
        const clicks = parseInt(lead.click_count || '0', 10);

        // Check engagement criteria
        let meetsThreshold = false;
        if (transition.operator === 'OR') {
          meetsThreshold = opens >= transition.min_opens || clicks >= transition.min_clicks;
        } else {
          meetsThreshold = opens >= transition.min_opens && clicks >= transition.min_clicks;
        }

        if (meetsThreshold) {
          // Graduate: enroll in next phase
          try {
            await enrollLeadInSequence(lead.lead_id, destCampaign.sequence_id, destCampaign.id);
            graduated++;
            console.log(`[PhaseGrad] ${transition.label}: graduated lead ${lead.lead_id} (opens: ${opens}, clicks: ${clicks})`);
          } catch (err: any) {
            console.warn(`[PhaseGrad] Failed to graduate lead ${lead.lead_id}: ${err.message}`);
          }
        } else {
          // Drop: zero or insufficient engagement
          dropped++;
          console.log(`[PhaseGrad] ${transition.label}: dropped lead ${lead.lead_id} (opens: ${opens}, clicks: ${clicks} — below threshold)`);
        }
      }

      totalGraduated += graduated;
      totalDropped += dropped;

      if (graduated > 0 || dropped > 0) {
        console.log(`[PhaseGrad] ${transition.label}: ${graduated} graduated, ${dropped} dropped`);
      }
    } catch (err: any) {
      console.error(`[PhaseGrad] ${transition.label} error: ${err.message}`);
    }
  }

  if (totalGraduated > 0 || totalDropped > 0) {
    console.log(`[PhaseGrad] Total: ${totalGraduated} graduated, ${totalDropped} dropped`);
  }
}

export function startScheduler(): void {
  // Reese Phase 1 — presence heartbeat. Touches ONLY Reese's own CommunityMember
  // row's last_active_at, on the same ~60s cadence a real student's browser uses
  // (pingPresence()), so the People panel's existing derivePresence() logic
  // (90s online threshold) reads Reese as online without any new real-time
  // infrastructure. Untracked in AiAgent run stats (not the same identity as
  // Reese's own registry row — a heartbeat touch is not a "Reese ran" event).
  cron.schedule('*/1 * * * *', () => {
    instrumentCronJob('ReesePresenceHeartbeat', async () => {
      const { runReesePresenceHeartbeat } = await import('./reese/reesePresenceHeartbeat');
      await runReesePresenceHeartbeat();
    }).catch((err) => {
      console.error('[Scheduler] Reese presence heartbeat error:', err);
    });
  });

  // AI Employee Consolidation Program, Employee #1 (Curriculum/Dara), Phase 4
  // — Dara's own real, tracked always-online cron, same generic mechanism as
  // Reese's own heartbeat above (agentBlueprint/agentPresenceHeartbeat.ts).
  cron.schedule('*/1 * * * *', () => {
    instrumentCronJob('DaraPresenceHeartbeat', async () => {
      const { runDaraPresenceHeartbeat } = await import('./curriculum/daraPresenceHeartbeat');
      await runDaraPresenceHeartbeat();
    }).catch((err) => {
      console.error('[Scheduler] Dara presence heartbeat error:', err);
    });
  });

  /**
   * The intern nudge cadence: the unattended pass that keeps coverage a process rather than a
   * person.
   *
   * Until this existed, `buildAllBriefs` had exactly one caller — an admin HTTP route — so if Ali
   * stopped pressing the button, communication stopped with him. Measured 2026-11-11: coverage was
   * perfect, and it was perfect because he pressed it on the 10th and again on the 11th.
   *
   * DAILY, because the floor Ali set is two days and a daily evaluation cannot let anyone exceed
   * it. The schedule is not what decides who hears from us: `cadence.decide` runs the strategic
   * triggers first and the two-day floor only catches whoever none of them found.
   *
   * DRY UNLESS EXPLICITLY TOLD OTHERWISE. `INTERN_NUDGE_CADENCE_SEND` must be exactly `on`.
   * Absent, misspelled, `true`, `1` and `yes` all mean dry, because the failure mode of a loose
   * check here is mail going to real interns that nobody approved. Going live is a deliberate act.
   *
   * `instrumentCronJob` gives it the same enabled/paused kill switch every other agent cron has,
   * so it can be stopped without a deploy.
   */
  cron.schedule('0 14 * * *', () => {
    instrumentCronJob('InternNudgeCadence', async () => {
      const { runCadence } = await import('./internship/nudgeBrief/cadenceRun');
      await runCadence({ dryRun: process.env.INTERN_NUDGE_CADENCE_SEND !== 'on' });
    }).catch((err) => {
      console.error('[Scheduler] Intern nudge cadence error:', err);
    });
  });

  // Process pending actions every 5 minutes
  cron.schedule('*/5 * * * *', () => {
    instrumentCronJob('ScheduledActionsProcessor', () => processScheduledActions()).catch((err) => {
      console.error('[Scheduler] Unexpected error:', err);
    });
  });

  // AI Workforce Management, Checkpoint D — AgentReportSubscription
  // dispatch. A single 15-minute tick checks every enabled subscription's
  // OWN local hour (via its real timezone) against its configured delivery
  // hour, rather than one cron job per timezone — real per-subscriber
  // timezone-safety without N schedules. The DB-unique-constrained insert
  // inside dispatchDueReportRuns() is the actual idempotency guard: a tick
  // that fires more than once inside the same delivery hour (or a retried
  // tick) cannot send the same period twice.
  cron.schedule('*/15 * * * *', () => {
    instrumentCronJob('AgentReportSubscriptionDispatch', async () => {
      const { dispatchDueReportRuns } = await import('./agentReportRunService');
      await dispatchDueReportRuns();
    }).catch((err) => {
      console.error('[Scheduler] Agent report subscription dispatch error:', err);
    });
  });

  // Real-enforcement scoping, Phase 1 (2026-09-20) — releases a held
  // ApprovalRequest that nobody reviewed within its real review window
  // (default), so the queue never holds an action indefinitely. Calls the
  // SAME approveApprovalRequest() the admin UI's Approve button calls — one
  // real code path, inherits the replay + idempotency guard for free.
  cron.schedule('*/15 * * * *', () => {
    instrumentCronJob('ApprovalRequestTimeoutSweep', async () => {
      const { sweepExpiredApprovalRequests } = await import('./workLedger/approvalRequestTimeoutJob');
      await sweepExpiredApprovalRequests();
    }).catch((err) => {
      console.error('[Scheduler] Approval request timeout sweep error:', err);
    });
  });

  // Explorer Growth OS - content registry sync (EPIC 5 T006).
  //
  // 02:50 UTC, THIRTY MINUTES BEFORE the nightly sequence below, whose Governor
  // step decides after the recompute. Ordering is the point again: the Governor
  // resolves content at decision time, so a registry refreshed after it runs
  // would serve yesterday's catalogue for a day.
  //
  // PROJECTS ONLY. It reads published curriculum and writes registry rows; it
  // decides nothing and sends nothing. The no-send guard's sweep now covers
  // services/explorerGrowth/content, so a mailer import there fails the build.
  //
  // runContentSync checks isExplorerFeatureEnabled('journeyIntelligence')
  // itself and returns {skippedReason:'flag_off'} when off, so this is dark
  // until both the master flag and the sub-flag are on. Registered in
  // agentRegistrySeed as ExplorerContentSync so it is pausable from
  // Admin > Agents without a redeploy.
  cron.schedule('50 2 * * *', () => {
    instrumentCronJob('ExplorerContentSync', async () => {
      await runContentSync();
    }).catch((err) => {
      console.error('[Scheduler] ExplorerContentSync failed:', err);
    });
  });

  // Build-ladder sweep (progression/milestoneSweep.ts): re-evaluates every
  // scored student so a milestone that became true without a trigger firing
  // (a back-published week, a push whose evaluator call failed, an approval
  // whose promotion hiccuped) is reflected by morning. Idempotent; one student
  // at a time; per-student failures are logged and never stop the pass.
  cron.schedule('40 3 * * *', () => {
    instrumentCronJob('ProgressionLadderSweep', async () => {
      await recomputeAllMilestonePromotions({ triggeredBy: 'scheduler' });
    }).catch((err) => {
      console.error('[Scheduler] ProgressionLadderSweep failed:', err);
    });
  });

  // Explorer Growth OS - recompute, then Governor, then draft render (C108).
  registerExplorerNightlySequence();

  // Growth Journey OS crons - the Phase 4 T408 nightly shadow decisions and, from Phase 5 T513, the executor - live in
  // services/scheduling/growthJourneyCrons.ts, registered here at the position the shadow block held.
  registerGrowthJourneyCrons();
  // Daily Meta ad spend pull; dormant until META_ADS_ACCESS_TOKEN is set. See adSpendCrons.ts.
  registerAdSpendCrons();
  // Close idle chat conversations (R4). Nothing calls POST /api/chat/close, so closeConversation()
  // had never run in production: 145 conversations all left 'active', and conversation_count 0 on
  // every admissions_memory row as a result. See chatConversationCrons.ts.
  registerChatConversationCrons();
  // Daily visitor geo-IP enrichment (GEO-1). The backfill was run by hand on 2026-11-11 and made
  // the snack bar render for the first time; the feed only looks back 72 hours, so without this
  // the bar goes dark again within about three days. Spawns the script as a child process on
  // purpose - see visitorGeoCrons.ts for why the 50MB reader must not live in this process.
  registerVisitorGeoCrons();
  // Deliver each agent domain's published build plan into its builder's GitHub repo every six
  // hours. Before this, the only caller of refreshRepoDocuments was the builder's own Sync
  // button, so a republished plan could sit undelivered for days: on 2026-11-24 five of seven
  // repos were eleven days behind and one builder was short credit she had already earned.
  // See planRepoSyncCrons.ts and docs/sessions/CC-20261124-w8nz-plan-repo-sync.md.
  registerPlanRepoSyncCrons();
  // Keep each Tab Board ticket (intern request / gov contract) in step every 15 minutes. See boardTicketSyncCrons.ts.
  registerBoardTicketSyncCrons();
  // Weekly Live buzz watch: re-check trend Shorts nightly until they post (WL9.2). See weeklyLiveBuzzWatchCrons.ts.
  registerWeeklyLiveBuzzWatchCrons();

  // Reliability alerting (Trust Center P1-5): rolling 15-min ai_events error-rate
  // check, alerts ali@colaberry.com on breach (2h in-memory cooldown, see
  // reliabilityAlertingService.ts). Cadence matches the check's own window.
  cron.schedule('*/15 * * * *', () => {
    instrumentCronJob('ReliabilityAlerting', async () => {
      const { runReliabilityAlertCheck } = await import('./reliabilityAlertingService');
      await runReliabilityAlertCheck();
    }).catch((err) => {
      console.error('[Scheduler] Reliability alerting error:', err);
    });
  });

  // ProofDesk Outcomes & Learning (Milestone 5, spec 20.4): once a day, resolve any
  // outcome_measurements row whose 7-day observation window has elapsed (scheduled by
  // ticketService.ts's done-hook). Daily cadence is enough for a 7-day window — no
  // need for the 5/15-min cadences used above.
  cron.schedule('0 4 * * *', () => {
    instrumentCronJob('ProofDeskOutcomeMeasurements', async () => {
      const { processDueOutcomeMeasurements } = await import('./outcomes/outcomeMeasurementService');
      const result = await processDueOutcomeMeasurements();
      if (result.processed > 0) {
        console.log('[Scheduler] ProofDesk outcome measurements processed:', result);
      }
    }).catch((err) => {
      console.error('[Scheduler] ProofDesk outcome measurements error:', err);
    });
  });

  // OH1t: keep the next Open House session in live_sessions (it used to exist only after a
  // manual script run) and book the countdown for anyone who registered before it existed.
  // Hourly, so a newly announced Open House is on our side within the hour. Sends nothing.
  cron.schedule('20 * * * *', () => {
    instrumentCronJob('OpenHouseSessionSync', async () => {
      const { syncOpenHouseCountdown } = await import('./openHouseSessionSync');
      await syncOpenHouseCountdown();
      // Dec 4: read who was in the Zoom room and count them as attended (moving anyone already
      // booked as missed to the attended track). Before the booking, so a first booking uses it.
      const { importRecentZoomAttendance } = await import('./openHouseZoomAttendance');
      await importRecentZoomAttendance();
      // OH1u: after an Open House ends, book Maya's attended / missed follow-up (one per person
      // per event). Books nothing while the follow-up campaign is not active. Never throws.
      const { bookRecentOpenHouseFollowups } = await import('./openHouseFollowup');
      await bookRecentOpenHouseFollowups();
      // Dec 4: people who missed an earlier Open House and are not registered for the next one get
      // one invite about a week before it (at most 2 ever). Never throws.
      const { runCarryForwardInvites } = await import('./openHouseCarryForward');
      await runCarryForwardInvites();
    }).catch((err) => {
      console.error('[Scheduler] Open House session sync error:', err);
    });
  });

  // OH1w: campaign membership exits. Anyone with nothing left to send in a running campaign is
  // finished, then moved or removed per the campaign's "when someone finishes" setting
  // (campaignMembership.ts). Sends nothing itself; a move is a normal, fully gated enrollment.
  cron.schedule('40 * * * *', () => {
    instrumentCronJob('CampaignExitSweep', async () => {
      const { sweepFinishedMembers } = await import('./campaignMembership');
      await sweepFinishedMembers();
    }).catch((err) => {
      console.error('[Scheduler] Campaign exit sweep error:', err);
    });
  });

  // GitHub repository-invitation sweep (SBP-GH). Accepts the collaborator
  // invitations students send us, which is the ONLY way the platform ever gets
  // push access to a student repo.
  //
  // WHY THIS RUNS HOURLY, AND WHY IT WAS THE HIGHEST-VALUE CRON WE WERE MISSING.
  // `sweepPendingInvitations` has existed and been tested since the SBP-GH work,
  // but it was only ever runnable by hand — it was scheduled nowhere. GitHub
  // expires a repository invitation after 7 days, and an expired one cannot be
  // recovered: only a fresh invitation from the student restores that access.
  // Measured on production 2026-08-23: of 28 connections with a repo,
  // `platform_can_push` was TRUE for exactly ONE — and that one only because a
  // human accepted the invitation by hand. `Samrawit26/jobflow_Agent` was
  // invited 2026-07-21 and expired unaccepted; that grant is gone.
  //
  // Hourly rather than daily because the cost of a miss is asymmetric: an empty
  // queue costs a single API request, while a missed window costs a student
  // their portfolio sync for the rest of the cohort.
  //
  // Safe to run unattended (see repoInvitations' header): it accepts only
  // invitations that already exist, never solicits one, never patches an EXPIRED
  // invitation — a PATCH on an expired invite returns a lying 204 and destroys
  // the evidence the student ever invited us — and never trusts a status code,
  // re-reading `permissions.push` to settle whether access was actually gained.
  // Ask GitHub, once a day, what access we actually hold on every connected
  // repo, and record it. `platform_can_push` is otherwise written only at
  // connect time and by the invitation sweep (as of 2026-09-17); a grant made
  // through any other path (a student adding us by hand and never pressing
  // Reconnect, a revocation, a repo rename) is invisible until something asks.
  // The script has existed since 2026-08-23 and was only ever run by hand;
  // three stale rows were found on 2026-09-17. ~25 GitHub reads a day.
  cron.schedule('23 6 * * *', () => {
    instrumentCronJob('GithubWriteAccessReconcile', async () => {
      const { reconcile } = await import('../scripts/reconcileRepoWriteAccess');
      const rows = await reconcile(true);
      const flipped = rows.filter((r) => r.now !== null && r.was !== 'unrecorded' && String(r.was) !== String(r.now));
      if (flipped.length) console.log('[Scheduler] GitHub write-access reconcile flipped:', flipped.map((r) => `${r.owner}/${r.repo} ${r.was}->${r.now}`));
      else console.log('[Scheduler] GitHub write-access reconcile: no changes across', rows.length, 'connections');
    }).catch((err) => {
      console.error('[Scheduler] GitHub write-access reconcile error:', err);
    });
  });

  cron.schedule('7 * * * *', () => {
    instrumentCronJob('GithubInvitationSweep', async () => {
      const { sweepPendingInvitations } = await import('./sbp/repoConnect/repoInvitations');
      const result = await sweepPendingInvitations({ correlationId: randomUUID() });
      // Silent on the common empty-queue case; loud when something happened or
      // when a grant was lost, because an expiry is a student we must go ask.
      if (result.accepted.length || result.expired.length || result.failed.length) {
        console.log('[Scheduler] GitHub invitation sweep:', {
          accepted: result.accepted.length,
          expired: result.expired.length,
          failed: result.failed.length,
          expired_repos: result.expired.map((i) => `${i.owner}/${i.repo}`),
        });
      }
    }).catch((err) => {
      console.error('[Scheduler] GitHub invitation sweep error:', err);
    });
  });

  // Reese Phase 2 (Autonomous Outreach) — daily scan of the approved pilot
  // cohort for two real risk signals; on a real, non-duplicate,
  // non-cadence-capped hit, sends one real autonomous DM + opens a ProofDesk
  // ticket (R3, shadow-mode governance). Registered in agentRegistrySeed.ts
  // ('ReeseAutonomousOutreachSweep') so instrumentCronJob()'s enabled/paused
  // gate actually applies — pause from Admin > Agents, no redeploy needed.
  cron.schedule('0 15 * * *', () => {
    instrumentCronJob('ReeseAutonomousOutreachSweep', async () => {
      const { runReeseAutonomousOutreachSweep } = await import('./reese/reeseAutonomousOutreachService');
      const result = await runReeseAutonomousOutreachSweep();
      console.log('[Scheduler] Reese autonomous outreach sweep:', {
        evaluated: result.evaluated, sent: result.sent, skipped: result.skipped,
      });
    }).catch((err) => {
      console.error('[Scheduler] Reese autonomous outreach sweep error:', err);
    });
  });

  // Reese Phase 2 (Autonomous Outreach) — daily follow-up/closure sweep for
  // already-open autonomous-outreach threads. Runs an hour after the sweep
  // above so a same-day new send's next_follow_up_due_at (+7 days) never
  // collides with this run. Registered as 'ReeseOutreachFollowUps' for the
  // same pause/kill-switch reason as the sweep above.
  cron.schedule('0 16 * * *', () => {
    instrumentCronJob('ReeseOutreachFollowUps', async () => {
      const { processDueReeseOutreachFollowUps } = await import('./reese/reeseOutreachFollowUpService');
      const result = await processDueReeseOutreachFollowUps();
      console.log('[Scheduler] Reese outreach follow-ups:', {
        processed: result.processed, signalCleared: result.signalCleared, goalMet: result.goalMet,
        followUpSent: result.followUpSent, escalated: result.escalated, dailyCapDeferred: result.dailyCapDeferred,
      });
    }).catch((err) => {
      console.error('[Scheduler] Reese outreach follow-ups error:', err);
    });
  });

  // Reese ticket auto-resolve (2026-08-16) — daily sweep of open student_support
  // (DM conversation) tickets. Registered in agentRegistrySeed.ts
  // ('ReeseStudentSupportSupersessionResolver', seeded enabled:false until the
  // reviewed historical clear succeeds) for the same instrumentCronJob() pause/
  // kill-switch reason as the two crons above. Runs an hour after the follow-up
  // sweep so all three of Reese's crons stay sequential and never collide.
  cron.schedule('0 17 * * *', () => {
    instrumentCronJob('ReeseStudentSupportSupersessionResolver', async () => {
      const { resolveReeseStudentSupportSupersession } = await import(
        '../intelligence/autonomy/reeseStudentSupportSupersessionResolver'
      );
      const result = await resolveReeseStudentSupportSupersession();
      console.log('[Scheduler] Reese student_support supersession resolver:', {
        checked: result.checked, closed: result.closed, breakdown: result.breakdown,
      });
    }).catch((err) => {
      console.error('[Scheduler] Reese student_support supersession resolver error:', err);
    });
  });

  // Reese ticket follow-up (2026-10-02) — daily sweep of open student_support
  // tickets that have gone quiet (Reese spoke last, no reply for 3+ days).
  // Registered in agentRegistrySeed.ts ('ReeseTicketFollowUpSweep') for the
  // same instrumentCronJob() pause/kill-switch reason as the three crons
  // above. Runs an hour after the supersession resolver so all four of
  // Reese's crons stay sequential and never collide.
  cron.schedule('0 18 * * *', () => {
    instrumentCronJob('ReeseTicketFollowUpSweep', async () => {
      const { processDueReeseTicketFollowUps } = await import('./reese/reeseTicketFollowUpService');
      const result = await processDueReeseTicketFollowUps();
      console.log('[Scheduler] Reese ticket follow-ups:', {
        evaluated: result.evaluated, sent: result.sent, escalated: result.escalated,
        dailyCapDeferred: result.dailyCapDeferred, heldForApproval: result.heldForApproval,
      });
    }).catch((err) => {
      console.error('[Scheduler] Reese ticket follow-up sweep error:', err);
    });
  });

  // Monthly batch rollover (00:10 America/Chicago, EVERY day). Closes any accelerator
  // batch whose month has passed and opens the current month's, so exactly one batch is
  // open — the invariant the whole monthly batch model rests on, because `open` is the
  // only status the public cohort list returns and `getNextCohort()` below would otherwise
  // start advertising the oldest open batch. Idempotent: on any day where the right batch
  // is already the only open one it writes nothing, which is why it runs daily rather than
  // on the 1st — a deploy or a restart over a month boundary cannot leave the rollover
  // missed. Refuses to close anything when the current month has no batch row at all
  // (zero open batches would block enrollment outright). ON unless
  // BATCH_ROLLOVER_ENABLED=false.
  if (env.batchRolloverEnabled) {
    cron.schedule(
      '10 0 * * *',
      () => {
        instrumentCronJob('BatchRollover', async () => {
          const { rollBatches } = await import('./batch/batchRolloverService');
          await rollBatches({ execute: true });
        }).catch((err) => {
          console.error('[Scheduler] Batch rollover error:', err);
        });
      },
      { timezone: 'America/Chicago' }
    );
  }

  // C10.18, the paid-member welcome. Every 15 minutes rather than daily: this is somebody's
  // first message after paying, and "within a quarter of an hour" is the difference between a
  // welcome and an afterthought. It is a sweep rather than a call in the payment path so that
  // all four paid-status writers are covered without any of them knowing it exists, and so a
  // mail outage can never affect a payment. Idempotent - the communication_logs row IS the
  // dedup - so a missed tick costs nothing and a double tick sends nothing twice.
  //
  // The flag defaults to FALSE, unlike the rollover above, and the asymmetry is the point: the
  // worst the rollover does is move a cohort row's status, which an admin can put back, while
  // an email cannot be put back. See config/env.ts.
  if (env.paidMemberWelcomeEnabled) {
    cron.schedule(
      '*/15 * * * *',
      () => {
        instrumentCronJob('PaidMemberWelcome', async () => {
          const { runPaidMemberWelcomeSweep } = await import('./welcome/paidMemberWelcomeService');
          await runPaidMemberWelcomeSweep({ execute: true });
        }).catch((err) => {
          console.error('[Scheduler] Paid member welcome error:', err);
        });
      },
      { timezone: 'America/Chicago' }
    );
  }

  // Refresh the student podcast catalog once per week (Monday 03:00 America/Chicago).
  // Scrapes the curated training-site index + enriches with Buzzsprout thumbnails/audio.
  cron.schedule(
    '0 3 * * 1',
    () => {
      instrumentCronJob('PodcastRefresh', async () => {
        const { refreshPodcasts } = await import('./podcast/podcastIngestionService');
        await refreshPodcasts();
      }).catch((err) => {
        console.error('[Scheduler] Podcast refresh error:', err);
      });
    },
    { timezone: 'America/Chicago' }
  );

  // Refresh the student blog library once per week (Monday 03:30 America/Chicago).
  // One fetch of training.colaberry.com/blog (__NEXT_DATA__ JSON) upserted by slug —
  // new posts appear automatically in the Blog type's auto-match pool.
  cron.schedule(
    '30 3 * * 1',
    () => {
      instrumentCronJob('BlogRefresh', async () => {
        const { refreshBlogPosts } = await import('./blog/blogIngestionService');
        await refreshBlogPosts();
      }).catch((err) => {
        console.error('[Scheduler] Blog refresh error:', err);
      });
    },
    { timezone: 'America/Chicago' }
  );

  // Feed Control — publish scheduled timeline cards whose release_date has arrived
  // (every 15 min). Idempotent; a no-op unless a card is scheduled with a date.
  cron.schedule(
    '*/15 * * * *',
    () => {
      instrumentCronJob('FeedReleaseTick', async () => {
        const { publishDueCards } = await import('./timeline/feedControlService');
        await publishDueCards();
      }).catch((err) => {
        console.error('[Scheduler] Feed release tick error:', err);
      });
    },
    { timezone: 'America/Chicago' }
  );

  // Daily content lifecycle (03:15 America/Chicago). AI News Flash: fetch free
  // AI-lab RSS feeds, dedup-upsert the library, and (when AI_NEWS_INGEST_ENABLED
  // =true) materialize up to AI_NEWS_MAX_PER_RUN fresh news cards (prod=3, code
  // floor 1 → ~3 LLM calls/day). Then prune: archive any generated (*_pipeline)
  // card older than 30 days out of the feed, so each generator holds a rolling
  // ~30-day window and cost stays bounded. Idempotent + cost-gated; see
  // aiNewsIngestionService + generatedContentRetention.
  cron.schedule(
    '15 3 * * *',
    () => {
      instrumentCronJob('AiNewsRefresh', async () => {
        const { refreshAiNews } = await import('./intel/aiNewsIngestionService');
        const { pruneGeneratedContent } = await import('./timeline/generatedContentRetention');
        await refreshAiNews(); // maxCards defaults to AI_NEWS_MAX_PER_RUN (prod=3)
        await pruneGeneratedContent(); // discard generated cards older than 30 days
      }).catch((err) => {
        console.error('[Scheduler] AI News refresh error:', err);
      });
    },
    { timezone: 'America/Chicago' }
  );

  // Intelligence pipelines — the 9 generators beyond AI News Flash (arXiv research,
  // tools, YouTube, quotes, eng-blogs, GitHub builds, MCP servers, Claude Code
  // techniques, market intel). Daily 03:45 CT, staggered 30 min after AiNewsRefresh
  // to spread LLM load. Each source self-registers via the sources barrel, is
  // cost-gated by its own <SLUG>_INGEST_ENABLED flag (default OFF → ships dark),
  // and is tracked per-source via instrumentCronJob(`Intel_<slug>`). Prune runs once
  // after the loop (shared 30-day generated-content retention).
  cron.schedule(
    '45 3 * * *',
    () => {
      (async () => {
        await import('./intel/sources'); // register all adapters (idempotent)
        const { listIntelSources, runIntelPipeline } = await import('./intel/intelPipeline');
        for (const src of listIntelSources()) {
          await instrumentCronJob(`Intel_${src.slug}`, async () => {
            await runIntelPipeline(src.slug);
          }).catch((err) => console.error(`[Scheduler] Intel ${src.slug} error:`, err));
        }
        const { pruneGeneratedContent } = await import('./timeline/generatedContentRetention');
        await pruneGeneratedContent();
      })().catch((err) => console.error('[Scheduler] Intel pipelines error:', err));
    },
    { timezone: 'America/Chicago' }
  );

  // Distill each active student's recent sessions into their evolving LearnerMemory
  // once nightly (02:15 America/Chicago) — the AI Mentor's "gets to know you over
  // weeks" engine. Idempotent per (enrollment, day); safe to re-run.
  cron.schedule(
    '15 2 * * *',
    () => {
      instrumentCronJob('LearnerMemoryDistill', async () => {
        const { runLearnerMemoryBatch } = await import('./runtime/learnerMemoryWriter');
        await runLearnerMemoryBatch();
      }).catch((err) => {
        console.error('[Scheduler] Learner memory distill error:', err);
      });
    },
    { timezone: 'America/Chicago' }
  );

  // Reconcile enrollment payment state from PaySimple every 30 minutes: payments
  // that went through become revenue; failed/reversed ones are subtracted. Ships
  // dark — only scheduled when PAYSIMPLE_SYNC_ENABLED=true (needs live read creds).
  if (env.paysimpleSyncEnabled) {
    cron.schedule('*/30 * * * *', () => {
      instrumentCronJob('PaySimplePaymentSync', async () => {
        const { syncPaySimplePayments } = await import('./paymentSyncService');
        await syncPaySimplePayments({});
      }).catch((err) => {
        console.error('[Scheduler] PaySimple payment sync error:', err);
      });
    });
    console.log('[Scheduler] PaySimplePaymentSync scheduled (*/30 * * * *)');
  }

  // Heal missed-webhook membership payments every 20 minutes: for OUR checkout
  // customers whose enrollment is still unpaid, link their live PaySimple membership
  // payment (scoped to our stored customer ids only — no amount/email matching, so
  // shared-gateway charges can't leak). Ships dark — PAYSIMPLE_APP_RECONCILE_ENABLED=true.
  if (env.paysimpleAppReconcileEnabled) {
    cron.schedule('*/20 * * * *', () => {
      instrumentCronJob('AppPaymentReconcile', async () => {
        const { reconcileAppPayments } = await import('./appPaymentReconcileService');
        const summary = await reconcileAppPayments({});

        // Healing via the checkout-window path means the WEBHOOK missed those payments.
        // The reconcile succeeding is exactly why that stays invisible, so say it out
        // loud rather than letting a broken primary path hide behind its safety net.
        if (summary.linkedByCheckoutWindow > 0) {
          const { emitAlert } = await import('./alertService');
          await emitAlert({
            type: 'warning',
            severity: 6,
            sourceType: 'system',
            impactArea: 'revenue',
            urgency: 'high',
            title: 'PaySimple payments are being healed by reconcile, not the webhook',
            description:
              `The reconcile job linked ${summary.linkedByCheckoutWindow} payment(s) ` +
              `($${(summary.linkedTotalCents / 100).toFixed(2)}) that the PaySimple webhook should have ` +
              `activated on its own. Students were briefly left on the wrong access level. ` +
              `Check webhook delivery and signature verification.`,
            metadata: {
              linked: summary.linked,
              linkedByCheckoutWindow: summary.linkedByCheckoutWindow,
              linkedTotalCents: summary.linkedTotalCents,
            },
          }).catch(() => {}); // alerting must never fail the reconcile
        }
      }).catch((err) => {
        console.error('[Scheduler] App payment reconcile error:', err);
      });
    });
    console.log('[Scheduler] AppPaymentReconcile scheduled (*/20 * * * *)');

    // Watch the webhook itself every 15 minutes. The reconcile above only notices a
    // problem once a payment is already late; this catches a total rejection run
    // (the 2026-08-12 shape) within minutes of it starting.
    cron.schedule('*/15 * * * *', () => {
      instrumentCronJob('PaySimpleWebhookHealth', async () => {
        const { webhookHealthSnapshot, evaluateWebhookHealth } = await import('./paysimpleWebhookHealth');
        const snapshot = webhookHealthSnapshot();
        const verdict = evaluateWebhookHealth(snapshot);
        if (!verdict.alert) return;

        const { emitAlert } = await import('./alertService');
        await emitAlert({
          type: verdict.type,
          severity: verdict.severity,
          sourceType: 'system',
          impactArea: 'revenue',
          urgency: verdict.type === 'critical' ? 'immediate' : 'high',
          title: verdict.title,
          description: verdict.description,
          metadata: { ...snapshot },
        });
      }).catch((err) => {
        console.error('[Scheduler] PaySimple webhook health check error:', err);
      });
    });
    console.log('[Scheduler] PaySimpleWebhookHealth scheduled (*/15 * * * *)');
  }

  // Renewal reminders, daily at 9am Central. 9am CT because it is a message about
  // somebody's money and it should land in their working day, not overnight.
  //
  // The job is now TWO messages, not one, because the platform stopped being all
  // manual on 2026-09-01 (docs/BILLING_MODEL.md, and the original exposure audit
  // at docs/RECURRING_BILLING_EXPOSURE.md for how it got here):
  //
  //   - no schedule (10 members): nothing collects when the period ends, so this
  //     mails a checkout link and the member has to act or the term lapses.
  //   - on a schedule (21 members): PaySimple collects on its own, so the same job
  //     sends a heads-up instead. It must NOT send them a payment link; paying a
  //     link a schedule is about to collect is how a member gets billed twice.
  //
  // Those are HEADCOUNTS, deduped by enrollment. A manual renewal leaves two rows
  // active, so counting rows here reads high and misfiles auto-pay members as
  // manual (the stale row has no schedule id on it).
  //
  // The branch is `DueReminder.autopay`, set from paysimple_schedule_id.
  //
  // Ships dark. RENEWAL_REMINDERS_ENABLED=true is the switch, and turning it on
  // starts mailing real paying customers, so it is deliberately not a default.
  // The job is idempotent on (subscription_id, period_end, reminder_kind), so a
  // container restart or a double-fire sends nothing a second time.
  if (env.renewalRemindersEnabled) {
    cron.schedule('0 9 * * *', () => {
      instrumentCronJob('RenewalReminders', async () => {
        const { runRenewalReminders } = await import('./renewal/renewalReminderService');
        await runRenewalReminders({ send: true });
      }).catch((err) => {
        console.error('[Scheduler] Renewal reminder error:', err);
      });
    }, { timezone: 'America/Chicago' });
    console.log('[Scheduler] RenewalReminders scheduled (0 9 * * * America/Chicago)');

    // Auto-pay disclosure, 08:30 CT, half an hour ahead of the reminders.
    //
    // A member who is about to be charged automatically must have been TOLD they
    // are on automatic billing, and the reminder is not that telling: it fires 7
    // days out, so anyone whose 7-day mark has already passed would learn it from
    // the charge itself. On 2026-09-01 that was 20 members, four of them holding
    // an older reminder that said the opposite.
    //
    // Ordering is deliberate. Running first means a member who gains a schedule
    // and is also due a reminder the same morning hears the disclosure first,
    // rather than a renewal note about billing they did not know was automatic.
    //
    // Once per member for ever, enforced by the SELECT excluding anyone who has
    // been sent this kind at any period_end, not just the current one. It shares
    // the reminder feature flag because both mail the same paying customers.
    cron.schedule('30 8 * * *', () => {
      instrumentCronJob('AutopayDisclosure', async () => {
        const { runAutopayNotices } = await import('./renewal/autopayNotice');
        const r = await runAutopayNotices({ send: true });
        console.log(`[Scheduler] AutopayDisclosure: considered=${r.considered} sent=${r.sent} skipped=${r.skipped.length} failed=${r.failed}`);
      }).catch((err) => {
        console.error('[Scheduler] Autopay disclosure error:', err);
      });
    }, { timezone: 'America/Chicago' });
    console.log('[Scheduler] AutopayDisclosure scheduled (30 8 * * * America/Chicago)');
  }

  // Billing watch, daily at 8am Central, an hour before the renewal reminders so a
  // broken collection path is known BEFORE the day's money depends on it.
  //
  // It is read only and it stays silent when the book is healthy. Every check in it
  // exists because that exact thing happened during the 2026-08 billing work and a
  // human found it by accident: subscriptions anchored to a repair date, a member
  // holding two active rows, three members lapsing into permanent silence, a card
  // that expired the month before its renewal. None of those announced themselves.
  //
  // It cannot touch a customer and it cannot move money, but "the worst it does
  // is email Ali" turned out to matter: the dev instance shares this scheduler
  // and its database has no reminders table and no schedule ids, so every
  // morning it mailed a false ACT NOW ("21 schedules not in our book", "check
  // could not run") next to the real report. Only the instance that owns the
  // renewal reminders owns the watch that precedes them, so it rides the same
  // switch (RENEWAL_REMINDERS_ENABLED on the production host, nowhere else).
  if (env.renewalRemindersEnabled) {
    cron.schedule('0 8 * * *', () => {
      instrumentCronJob('BillingWatch', async () => {
        const { runBillingWatch } = await import('./billing/billingHealthReport');
        const r = await runBillingWatch({ send: true, reconcile: true });
        console.log(`[Scheduler] BillingWatch: needsAttention=${r.needsAttention} sent=${r.sent}`);
      }).catch((err) => {
        console.error('[Scheduler] Billing watch error:', err);
      });
    }, { timezone: 'America/Chicago' });
    console.log('[Scheduler] BillingWatch scheduled (0 8 * * * America/Chicago)');
  } else {
    console.log('[Scheduler] BillingWatch not scheduled (RENEWAL_REMINDERS_ENABLED is off on this instance)');
  }

  // Reap idle preview stacks every 5 minutes (stops stacks untouched for 30 min).
  cron.schedule('*/5 * * * *', () => {
    instrumentCronJob('PreviewStackReaper', async () => {
      const { reapIdlePreviewStacks } = await import('./previewStackReaper');
      const result = await reapIdlePreviewStacks();
      if (result.stopped.length > 0) {
        console.log(`[PreviewReaper] Stopped ${result.stopped.length} idle stacks:`, result.stopped.join(', '));
      }
    }).catch((err: any) => {
      console.error('[PreviewReaper] error:', err?.message);
    });
  });

  // Recover stale processing actions every 15 minutes
  cron.schedule('*/15 * * * *', () => {
    instrumentCronJob('StaleActionRecovery', () => recoverStaleActions().then(() => {})).catch((err) => {
      console.error('[Scheduler] Stale recovery error:', err);
    });
  });

  // Detect no-show strategy calls every 15 minutes
  cron.schedule('2,17,32,47 * * * *', () => {
    instrumentCronJob('NoShowDetector', () => detectNoShows()).catch((err) => {
      console.error('[Scheduler] No-show detection error:', err);
    });
  });

  // Campaign watchdog: detect silent failures and auto-recover every 7 minutes
  cron.schedule('*/7 * * * *', () => {
    instrumentCronJob('CampaignWatchdog', async () => {
      const { runWatchdog } = require('./campaignWatchdogService');
      await runWatchdog();
    }).catch((err: any) => {
      console.error('[Scheduler] Campaign watchdog error:', err.message);
    });
  });

  // Compute ICP insights daily at 2 AM, then auto-refresh active ICP profiles
  cron.schedule('0 2 * * *', () => {
    instrumentCronJob('ICPInsightComputer', async () => {
      console.log('[Scheduler] Running daily ICP insight computation...');
      await computeInsights(90);

      // Auto-refresh stats for ICP profiles linked to active campaigns
      const { refreshProfileStats } = require('./icpProfileService');
      const { ICPProfile } = require('../models');
      const activeProfiles = await ICPProfile.findAll({
        include: [{ model: Campaign, as: 'campaign', where: { status: 'active' }, required: true }],
      });
      if (activeProfiles.length > 0) {
        console.log(`[Scheduler] Refreshing stats for ${activeProfiles.length} active ICP profile(s)...`);
        for (const profile of activeProfiles) {
          await refreshProfileStats(profile.id).catch((err: any) =>
            console.error(`[Scheduler] Profile stats refresh error (${profile.id}):`, err.message),
          );
        }
        console.log('[Scheduler] ICP profile stats refresh complete');
      }
    }).catch((err) => {
      console.error('[Scheduler] ICP insight computation error:', err);
    });
  });

  // Behavioral signal detection: analyze closed sessions every 10 minutes
  cron.schedule('*/10 * * * *', () => {
    instrumentCronJob('BehavioralSignalDetector', async () => {
      if (!env.enableVisitorTracking) return;
      const signalsDetected = await detectSignalsForRecentSessions();
      if (signalsDetected > 0) {
        console.log(`[Scheduler] Detected ${signalsDetected} behavioral signal(s) from recent sessions`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Behavioral signal detection error:', err.message);
    });
  });

  // Intent score recomputation: update scores for visitors with recent signals every 15 minutes
  cron.schedule('7,22,37,52 * * * *', () => {
    instrumentCronJob('IntentScoreRecomputer', async () => {
      if (!env.enableVisitorTracking) return;
      const scored = await recomputeRecentIntentScores();
      if (scored > 0) {
        console.log(`[Scheduler] Recomputed intent scores for ${scored} visitor(s)`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Intent score recomputation error:', err.message);
    });
  });

  // Behavioral trigger evaluation: every 10 minutes (after signal detection)
  cron.schedule('5,15,25,35,45,55 * * * *', () => {
    instrumentCronJob('BehavioralTriggerEvaluator', async () => {
      if (!env.enableVisitorTracking) return;
      const enrolled = await evaluateBehavioralTriggers();
      if (enrolled > 0) {
        console.log(`[Scheduler] Behavioral triggers enrolled ${enrolled} lead(s)`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Behavioral trigger evaluation error:', err.message);
    });
  });

  // Mandrill open/click poll — webhooks are unreliable because older webhooks
  // (school system) consume open/click events before ours. Poll API every 30 min.
  // Attribution, dedup, recording AND the search request live in
  // mandrillEngagementPoll.ts, where each rule has a test: match the SENT EMAIL
  // BY SUBJECT (never by recency); ask only for campaign-tagged mail over a
  // two-day window at the API's 1,000 cap (a bare `*` at 100 saw none of ours).
  cron.schedule('5,35 * * * *', () => {
    instrumentCronJob('MandrillOpenClickPoll', async () => {
      const axios = require('axios');
      const apiKey = env.mandrillApiKey;
      if (!apiKey) return;
      const { InteractionOutcome } = require('../models');
      const now = new Date();
      try {
        const r = await axios.post(
          'https://mandrillapp.com/api/1.0/messages/search.json',
          { key: apiKey, ...buildSearchRequest(now) },
          { timeout: 20000 },
        );
        if (!Array.isArray(r.data)) {
          console.warn('[Mandrill Poll] Unexpected response shape; nothing recorded');
          return;
        }
        if (searchSaturated(r.data)) {
          console.warn(`[Mandrill Poll] Result hit the ${r.data.length}-message cap; some campaign mail in the window was not scanned`);
        }
        const summary = await recordMandrillEngagement(
          r.data as MandrillSearchMessage[],
          { Lead, ScheduledEmail, InteractionOutcome },
          searchWindowStart(now),
        );
        if (summary.opens > 0 || summary.clicks > 0 || summary.failed > 0) {
          console.log(`[Mandrill Poll] Scanned ${summary.seen}; recorded ${summary.opens} opens, ${summary.clicks} clicks; ${summary.unattributed} on messages this platform did not send; ${summary.failed} failed`);
        }
      } catch (err: any) {
        console.error('[Mandrill Poll] Error:', err.message);
      }
    });
  });

  // Visitor data retention: delete page_events older than 90 days
  cron.schedule('0 3 * * *', () => {
    instrumentCronJob('PageEventCleanup', async () => {
      const { PageEvent } = require('../models');
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 90);
      const deleted = await PageEvent.destroy({
        where: { timestamp: { [Op.lt]: cutoff } },
      });
      if (deleted > 0) {
        console.log(`[Scheduler] Cleaned up ${deleted} page events older than 90 days`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Page event cleanup failed:', err.message);
    });
  });

  // Chat message retention: delete chat_messages older than 180 days
  cron.schedule('30 3 * * *', () => {
    instrumentCronJob('ChatMessageCleanup', async () => {
      const { ChatMessage } = require('../models');
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 180);
      const deleted = await ChatMessage.destroy({
        where: { timestamp: { [Op.lt]: cutoff } },
      });
      if (deleted > 0) {
        console.log(`[Scheduler] Cleaned up ${deleted} chat messages older than 180 days`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Chat message cleanup failed:', err.message);
    });
  });

  console.log('[Scheduler] AI-powered multi-channel campaign scheduler started (every 5 minutes)');
  console.log('[Scheduler] Channels: email (Mandrill), voice (Synthflow), sms (placeholder)');
  console.log('[Scheduler] AI generation: enabled for actions with ai_instructions');
  console.log('[Scheduler] No-show detection: every 15 minutes');
  console.log('[Scheduler] ICP insight computation: daily at 2 AM');
  console.log('[Scheduler] Page event data retention cleanup: daily at 3 AM (90-day retention)');
  console.log('[Scheduler] Behavioral signal detection: every 10 minutes');
  console.log('[Scheduler] Intent score recomputation: every 15 minutes');
  console.log('[Scheduler] Behavioral trigger evaluation: every 10 minutes (offset)');
  console.log('[Scheduler] Chat message retention cleanup: daily at 3:30 AM (180-day retention)');

  // Opportunity score recomputation — every 20 minutes (offset from other jobs)
  cron.schedule('3,23,43 * * * *', () => {
    instrumentCronJob('OpportunityScoreRecomputer', async () => {
      const scored = await recomputeActiveOpportunityScores();
      if (scored > 0) {
        console.log(`[Scheduler] Recomputed opportunity scores for ${scored} lead(s)`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Opportunity score recomputation error:', err.message);
    });
  });
  console.log('[Scheduler] Opportunity score recomputation: every 20 minutes');

  // Email digest — check every hour at :00
  cron.schedule('0 * * * *', () => {
    instrumentCronJob('EmailDigest', async () => {
      const { getSetting } = require('./settingsService');
      const enabled = await getSetting('digest_enabled');
      if (!enabled) return;

      const frequency = (await getSetting('digest_frequency')) || 'daily';
      const sendHour = parseInt(String(await getSetting('digest_send_hour') ?? 7), 10);
      const sendDay = parseInt(String(await getSetting('digest_send_day') ?? 1), 10);

      const now = new Date();
      if (now.getHours() !== sendHour) return;
      if (frequency === 'weekly' && now.getDay() !== sendDay) return;

      console.log(`[Scheduler] Generating ${frequency} digest email...`);
      const { compileDigestData } = require('./digestService');
      const { sendDigestEmail } = require('./emailService');
      const data = await compileDigestData(frequency);
      await sendDigestEmail(data);
      console.log(`[Scheduler] ${frequency} digest email sent successfully`);
    }).catch((err: any) => {
      console.error('[Scheduler] Digest email failed:', err.message);
    });
  });
  console.log('[Scheduler] Email digest: hourly check (sends at configured hour/day)');

  // -- Campaign Graduation (Phase 1 → 2 → 3) every 6 hours --
  cron.schedule('0 */6 * * *', () => {
    instrumentCronJob('CampaignGraduation', async () => {
      const { runGraduationCycle } = require('./campaignGraduationService');
      const result = await runGraduationCycle();
      if (result.phase1_to_2 > 0 || result.phase2_to_3 > 0) {
        console.log(`[Scheduler] Campaign graduation: ${result.phase1_to_2} Phase1→2, ${result.phase2_to_3} Phase2→3`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Campaign graduation error:', err.message);
    });
  });
  console.log('[Scheduler] Campaign graduation: every 6 hours');

  // -- Inbox Intel Case Auto-Sync: hourly, on the hour --
  // Turns Ali's real inbox (email + Basecamp, filtered through Inbox COS's
  // classification) into Cases without him having to search a person/topic
  // first. Read-only against mail/Basecamp/Inbox COS; only creates Case/
  // CaseItem rows in ASSESSING state, same as manual "Discover Related
  // Work" — never auto-approves or auto-executes anything.
  cron.schedule('0 * * * *', () => {
    instrumentCronJob('InboxCaseAutoSync', async () => {
      const { runAutoSync } = require('./inboxCase/caseAutoSyncService');
      const result = await runAutoSync('cron', 'system');
      console.log(
        `[Scheduler] Inbox case auto-sync: ${result.newCasesCreated} new case(s), ${result.itemsAdded} item(s), ${result.emailsSkippedUnclassified} unclassified skipped`
      );
    }).catch((err: any) => {
      console.error('[Scheduler] Inbox case auto-sync error:', err.message);
    });
  });
  console.log('[Scheduler] Inbox case auto-sync: hourly, on the hour');

  // /inbox-zero T16 — inbox liveness (Ali: "If I delete something from my
  // inbox, then it should not show up on this report"). Every five minutes,
  // ask the providers about the stalest open case items — bounded to 150 a
  // pass, never-checked rows first — so anything Ali archived or deleted
  // leaves the console within minutes. Offset from :00 so it does not start
  // at the same instant as the hourly auto-sync (which does its own pass);
  // an overlap is harmless — every write is idempotent and a double
  // settle is caught and logged, never thrown. Read-only
  // against the outside world; dispositions only what has already left
  // the inbox, through the engine's own closure guard.
  cron.schedule('2-57/5 * * * *', () => {
    instrumentCronJob('InboxLivenessReconcile', async () => {
      const { reconcileLiveness } = require('./inboxCase/inboxLivenessService');
      const r = await reconcileLiveness({ correlationId: require('crypto').randomUUID() }); // UUID: inbox_case_events.correlation_id
      console.log(
        `[Scheduler] Inbox liveness: ${r.checked} checked, ${r.live} live, ${r.gone} gone, ${r.unverifiable} unverifiable, ${r.skipped_backoff} skipped (backoff), ${r.cases_closed.length} case(s) closed, ${r.close_blocked.length} blocked`
      );
    }).catch((err: any) => {
      console.error('[Scheduler] Inbox liveness error:', err.message);
    });
  });
  console.log('[Scheduler] Inbox liveness reconcile: every 5 minutes (offset :02)');

  // -- Inbox Chief of Staff --
  try {
    const { startInboxScheduler } = require('./inbox/inboxScheduler');
    startInboxScheduler();
    console.log('[Scheduler] Inbox COS scheduler started (sync 60s, classify 65s, digest 4h, learning 24h)');
  } catch (err: any) {
    console.error('[Scheduler] Inbox COS scheduler failed to start:', err.message);
  }

  // -- Missed Opportunities Report — daily executive brief at 8:00 PM CT --
  // Safety net against Inbox COS false negatives. The send is idempotent
  // (one per CT date), so the timezone-pinned cron is safe to re-fire.
  cron.schedule('0 20 * * *', () => {
    instrumentCronJob('MissedOpportunitiesReport', async () => {
      const { runMissedOpportunitiesReport } = require('./inbox/missedOpportunitiesEmailService');
      const result = await runMissedOpportunitiesReport();
      console.log(`[Scheduler] Missed Opportunities Report:`, JSON.stringify(result));
    }).catch((err: any) => {
      console.error('[Scheduler] Missed Opportunities Report error:', err.message);
    });
  }, { timezone: 'America/Chicago' });
  console.log('[Scheduler] Missed Opportunities Report: daily at 8:00 PM CT');

  // -- Curriculum video link health — daily at 6:20 AM CT --
  // 141 of the curriculum's 155 videos are third-party YouTube links that can be
  // deleted, made private or have embedding disabled with no change on our side.
  // Because every week's evaluation is gated on section_complete{learn, week},
  // one dead video silently seals that week's evaluation -> survey -> reflection
  // chain. Until 2026-08-21 the only detector was a student writing in.
  //
  // Runs before the working day so a break is triaged before class. The check is
  // idempotent (one run per CT date) and read-only: it never edits a card,
  // because choosing a replacement video is a curriculum judgement.
  //
  // OFF unless CURRICULUM_VIDEO_HEALTH_ENABLED=true. Alerts match the catch-all
  // alert_subscriptions row, so enabling this starts real notifications; run it
  // once with { dryRun: true } first.
  if (env.curriculumVideoHealthEnabled) {
    cron.schedule('20 6 * * *', () => {
      instrumentCronJob('CurriculumVideoLinkHealth', async () => {
        const { runVideoLinkHealthCheck } = require('./curriculumHealth/videoLinkHealthService');
        const result = await runVideoLinkHealthCheck();
        // `unverified`, `untrusted_batches` and the three-way ownership split are
        // logged because a quiet run and a blindfolded run look identical
        // otherwise. A run with untrusted batches found nothing because it could
        // not see, not because everything is fine. `quota_units` is logged so the
        // YouTube Data API cost is an observed number, not an estimate.
        console.log('[Scheduler] Curriculum video link health:', JSON.stringify({
          skipped: result.skipped, reason: result.reason, checked: result.checked, healthy: result.healthy,
          unknown: result.unknown, failures: result.failures.length, sealed_weeks: result.sealed_weeks,
          throttled: result.throttled, untrusted_batches: result.untrusted_batches,
          unverified: result.unverified, quota_units: result.quota_units, ownership: result.ownership,
        }));
      }).catch((err: any) => {
        console.error('[Scheduler] Curriculum video link health error:', err.message);
      });
    }, { timezone: 'America/Chicago' });
    console.log('[Scheduler] Curriculum video link health: daily at 6:20 AM CT');
  } else {
    console.log('[Scheduler] Curriculum video link health: DISABLED (set CURRICULUM_VIDEO_HEALTH_ENABLED=true)');
  }

  // -- Deleted/Spam ingestion for Deleted-Email Recovery — hourly --
  // Keeps inbox_deleted_emails fresh so the report's "Deleted But Potentially
  // Valuable" section has data without putting external API calls in the
  // request path. Idempotent (unique provider+message_id) and bounded.
  cron.schedule('25 * * * *', () => {
    instrumentCronJob('InboxDeletedSync', async () => {
      const { syncDeletedAndSpam } = require('./inbox/inboxDeletedSyncService');
      const result = await syncDeletedAndSpam();
      if (result.created > 0) console.log(`[Scheduler] Deleted/spam sync: ${result.created} new of ${result.scanned} scanned`);
    }).catch((err: any) => {
      console.error('[Scheduler] Deleted/spam sync error:', err.message);
    });
  });
  console.log('[Scheduler] Deleted/spam ingestion: hourly at :25');

  // -- Accelerator Session Lifecycle --

  /**
   * OH-6: remind the people who registered for an Open House, and nobody else.
   *
   * Eventbrite reminds the people who registered on Eventbrite. Nobody who signs
   * up on our landing page is one of them, so without this they are told when and
   * how to attend by nothing at all.
   *
   * Three things make this different from the cohort sweep beside it, and each is
   * a correctness property rather than a style choice:
   *
   *  1. RECIPIENTS ARE THE REGISTRATIONS. Not the cohort. Confirmed by Ali on
   *     2026-11-10, against a standing rule never to bulk-email students.
   *
   *  2. ARMING IS PER RECIPIENT. An Open House's roster grows until the doors
   *     open, so a single stamp on the session would either silence a late
   *     registrant for ever or re-mail everybody every thirty minutes.
   *
   *  3. IT FAILS CLOSED. Anything unresolvable — no event id, no start, a session
   *     already under way — sends to nobody and says so in the log. A missed
   *     reminder can be re-sent by hand; mail that went out cannot be recalled.
   */
  async function runOpenHouseReminderSweep(session: any): Promise<void> {
    const eventId = openHouseEventIdOf(session);
    if (!eventId) return; // unreachable from the call site; kept so this is safe alone

    // OH1 (Ali, 2026-11-17): the Open House countdown is a Maya campaign. Once it is
    // live it owns the reminders, and this sweep stands down so nobody gets two. While
    // the campaign is not live (not set up, awaiting approval, paused) this sweep is the
    // safety net, and it sends the Open House email, never the class template.
    try {
      const { isOpenHouseCountdownLive } = await import('./openHouseCountdown');
      if (await isOpenHouseCountdownLive()) return;
    } catch (err: any) {
      console.error(`[Scheduler] Open House ${eventId}: countdown campaign check failed, sending the plain reminder:`, err.message);
    }

    const startsAt = classInstant(session.session_date, session.start_time);
    if (!startsAt || Number.isNaN(startsAt.getTime())) {
      console.error(`[Scheduler] Open House ${session.id}: unreadable start, sending nothing`);
      return;
    }

    const window = reminderWindowFor(hoursUntil(startsAt, new Date()));
    if (!window) return; // too early, or already started

    const pending = await listRegistrationsAwaitingReminder(eventId, window);
    if (pending.length === 0) return;

    // Suppression is checked where the account is known. A registration with no
    // enrollment still gets its reminder: they asked for this specific event, and
    // the note is transactional rather than marketing.
    const withAccounts = pending.filter((r) => r.enrollment_id);
    const enrollments = withAccounts.length
      ? await Enrollment.findAll({ where: { id: withAccounts.map((r) => r.enrollment_id as string) } })
      : [];
    const suppressedIds = new Set(
      enrollments.filter((e: any) => isNotificationSuppressed(e)).map((e: any) => String(e.id)),
    );

    let sent = 0;
    let withheld = 0;
    for (const r of pending) {
      if (r.enrollment_id && suppressedIds.has(String(r.enrollment_id))) {
        // Stamped anyway: the decision for this window has been made for this
        // person, and leaving it null would re-evaluate them every thirty minutes.
        await markRegistrationReminded(r.registration_id, window);
        withheld += 1;
        continue;
      }
      // Stop guard (R4 stop B): NOT stamped and not sent; the sweep stops here.
      if (await heldBySendStop('open_house_reminder', 'B', { session_id: String(session.id) })) break;
      try {
        await sendSessionReminder({
          to: r.email,
          fullName: r.name || '',
          sessionTitle: session.title,
          sessionNumber: session.session_number,
          sessionDate: session.session_date,
          startTime: session.start_time,
          sessionId: String(session.id),
          meetingLink: session.meeting_link || null,
          materialsJson: session.materials_json || null,
          isOneHour: window === '1h',
          isOpenHouse: true,
        });
        // Stamped immediately after the send, per recipient, so an interrupted
        // sweep re-sends at most the one in flight rather than the whole list.
        await markRegistrationReminded(r.registration_id, window);
        sent += 1;
      } catch (err: any) {
        // NOT stamped: a failed send is retried on the next tick while the window
        // is still open. That is the one case where a duplicate is possible, and
        // it is the right trade against silence.
        console.error(`[Scheduler] Open House ${window} reminder failed for ${redactForLogs(r.email)}:`, err.message);
      }
    }
    console.log(`[Scheduler] Open House ${eventId}: ${window} reminder sent to ${sent}, withheld from ${withheld} paused`);
  }

  // Session reminders: check every 30 minutes. Arming is persisted on the session
  // row (reminder_24h_sent_at / reminder_1h_sent_at), NOT in process memory: this
  // used to be an in-process Set, so every deploy re-armed both sends and the next
  // sweep re-mailed the whole cohort — see ensureSessionReminderSchema.ts.
  cron.schedule('*/30 * * * *', () => {
    instrumentCronJob('SessionReminders', async () => {
      // Stop guard (R4 stop A): while stopped, no reminder is sent and nothing is armed;
      // Meet links are still ensured (not contact). Stateless (X5): a reminder whose
      // window passed during the stop is never sent.
      const remindersStopped = await heldBySendStop('session_reminders', 'A');
      // 24-hour reminders
      const upcoming24h = await getUpcomingSessions(24);
      for (const session of upcoming24h) {
        // Ensure a teaching Meet link exists before reminding (idempotent; retries
        // each tick until it succeeds, so a transient Google failure self-heals).
        await ensureSessionMeetLink(session).catch((err: any) =>
          console.error(`[Scheduler] Meet link ensure failed for session ${session.id}:`, err.message)
        );
        if (remindersStopped) continue;
        // OH-6: an Open House is reminded from its REGISTRATIONS, never from the
        // cohort, and is handled entirely here — this sweep's 24h query is a
        // superset of the 1h one, so the window is decided once, below.
        //
        // The `continue` is the safety property, not a tidiness one: an Open
        // House session must never reach the cohort path underneath. Its
        // registrants are Explorers, and that cohort held 957 accounts against 2
        // registrations on 2026-11-10.
        if (openHouseEventIdOf(session)) {
          await runOpenHouseReminderSweep(session);
          continue;
        }
        if (session.reminder_24h_sent_at) continue; // Already sent, and it survives restarts
        // Per-session opt-out (email_trigger_config.student_email === false): no mail.
        if (isSessionStudentEmailOff(session)) {
          console.log(`[Scheduler] Session ${session.session_number}: student email off for this session, 24h reminder not sent`);
          continue;
        }
        const enrollments = await Enrollment.findAll({
          where: { cohort_id: session.cohort_id, status: 'active' },
        });
        // Withhold from anyone whose notifications are paused. NOTE: arming
        // below still keys off the FULL roster, not this filtered list — a
        // cohort where everyone is paused must still arm, or this session is
        // re-entered every tick forever.
        const { notifiable, suppressed } = partitionNotifiable(enrollments);
        if (suppressed.length > 0) {
          console.log(`[Scheduler] Session ${session.session_number}: withheld 24h reminder from ${suppressed.length} paused enrollment(s)`);
        }
        let stopped24h = false;
        for (const e of notifiable) {
          // Stop guard (R4 stop B): a stop mid-loop leaves the session un-armed.
          if (await heldBySendStop('session_reminders', 'B', { session_id: String(session.id) })) { stopped24h = true; break; }
          await sendSessionReminder({
            to: e.email,
            fullName: e.full_name,
            sessionTitle: session.title,
            sessionNumber: session.session_number,
            sessionDate: session.session_date,
            startTime: session.start_time,
            sessionId: String(session.id),
            meetingLink: session.meeting_link || null,
            materialsJson: session.materials_json || null,
            isOneHour: false,
          }).catch((err: any) => console.error(`[Scheduler] Session reminder failed for ${redactForLogs(e.email)}:`, err.message));
        }
        if (enrollments.length > 0 && !stopped24h) {
          await session.update({ reminder_24h_sent_at: new Date() });
          console.log(`[Scheduler] Sent 24h reminders for session ${session.session_number} to ${notifiable.length} participant(s)`);
        }
      }

      // 1-hour reminders
      const upcoming1h = await getUpcomingSessions(1);
      for (const session of upcoming1h) {
        // Already handled by the 24h pass above, which sees every session this
        // query returns. Skipped rather than re-entered so an Open House cannot
        // be swept twice in one tick.
        if (openHouseEventIdOf(session)) continue;
        if (remindersStopped) continue;
        if (session.reminder_1h_sent_at) continue; // Already sent, and it survives restarts
        if (isSessionStudentEmailOff(session)) {
          console.log(`[Scheduler] Session ${session.session_number}: student email off for this session, 1h reminder not sent`);
          continue;
        }
        const enrollments = await Enrollment.findAll({
          where: { cohort_id: session.cohort_id, status: 'active' },
        });
        // Same withholding as the 24h sweep; arming still keys off the full roster.
        const { notifiable, suppressed } = partitionNotifiable(enrollments);
        if (suppressed.length > 0) {
          console.log(`[Scheduler] Session ${session.session_number}: withheld 1h reminder from ${suppressed.length} paused enrollment(s)`);
        }
        let stopped1h = false;
        for (const e of notifiable) {
          if (await heldBySendStop('session_reminders', 'B', { session_id: String(session.id) })) { stopped1h = true; break; }
          await sendSessionReminder({
            to: e.email,
            fullName: e.full_name,
            sessionTitle: session.title,
            sessionNumber: session.session_number,
            sessionDate: session.session_date,
            startTime: session.start_time,
            sessionId: String(session.id),
            meetingLink: session.meeting_link || null,
            materialsJson: session.materials_json || null,
            isOneHour: true,
          }).catch((err: any) => console.error(`[Scheduler] Session 1h reminder failed for ${redactForLogs(e.email)}:`, err.message));
        }
        if (enrollments.length > 0 && !stopped1h) {
          await session.update({ reminder_1h_sent_at: new Date() });
          console.log(`[Scheduler] Sent 1h reminders for session ${session.session_number} to ${notifiable.length} participant(s)`);
        }
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Session reminder error:', err.message);
    });
  });

  // Auto-mark sessions as live (15 min before start) and completed (30 min after end)
  cron.schedule('*/5 * * * *', () => {
    instrumentCronJob('SessionLifecycle', async () => {
      const toLive = await getSessionsToMarkLive();
      for (const session of toLive) {
        await session.update({ status: 'live' });
        console.log(`[Scheduler] Session ${session.session_number} "${session.title}" marked as live`);

        // Post the check-in QR into the session's Colaberry Commons waiting
        // room (ensureRoomForSession provisions one per session) so a student
        // already in the room sees it the moment class goes live. Best-effort
        // and idempotent (marker) — a missing room or a cron re-run must never
        // block/duplicate the status flip above.
        await postLiveClassQrToRoom(session).catch((err: any) =>
          console.error(`[Scheduler] Live-class QR post failed for session ${session.id}:`, err.message)
        );
      }

      const toComplete = await getSessionsToMarkCompleted();
      for (const session of toComplete) {
        await session.update({ status: 'completed' });
        console.log(`[Scheduler] Session ${session.session_number} "${session.title}" marked as completed`);

        // Generate the AI recap (best-effort) — surfaced to absentees in the Today
        // "you missed it" replay card. (Wiring it into the recap email is a follow-up.)
        await generateSessionRecap(session).catch((err: any) =>
          console.error(`[Scheduler] Recap generation failed for session ${session.id}:`, err.message)
        );

        // Fill leave_time/duration for anyone who self-joined but never left.
        await finalizeSessionAttendance(session.id).catch((err: any) =>
          console.error(`[Scheduler] Attendance finalize failed for session ${session.id}:`, err.message)
        );

        // Post-completion: detect absences, send recap emails, recompute readiness
        const absentees = await detectAbsentParticipants(session.id);
        // Per-session opt-out: absences are still RECORDED above; only the
        // missed-session mail and the absence alert it would raise are withheld.
        const sessionEmailOff = isSessionStudentEmailOff(session);
        if (sessionEmailOff && absentees.length > 0) {
          console.log(`[Scheduler] Session ${session.session_number}: student email off for this session, withheld missed-session mail from ${absentees.length} absentee(s)`);
        }
        for (const { enrollment, consecutiveMisses, missedTitles } of sessionEmailOff ? [] : absentees) {
          // Attendance is still RECORDED for a paused student (detectAbsentParticipants
          // above already wrote the record) — pausing notifications must not quietly
          // edit somebody's academic history. Only the mail is withheld.
          if (isNotificationSuppressed(enrollment)) {
            console.log(`[Scheduler] Withheld missed-session mail for a paused enrollment on session ${session.session_number}`);
            continue;
          }
          // Send missed session recap. Stop guard (R4 stop B): skipped while stopped (not
          // sent later); the staff absence alert below is unaffected.
          const missedStopped = await heldBySendStop('missed_session_email', 'B', { session_id: String(session.id) });
          if (!missedStopped) await sendMissedSessionEmail({
            to: enrollment.email,
            fullName: enrollment.full_name,
            sessionTitle: session.title,
            sessionNumber: session.session_number,
            sessionDate: session.session_date,
            recordingUrl: session.recording_url || null,
            materialsJson: session.materials_json || null,
            consecutiveMisses,
          }).catch((err: any) => console.error(`[Scheduler] Missed session email failed for ${redactForLogs(enrollment.email)}:`, err.message));

          // Alert admin if 2+ consecutive absences
          if (consecutiveMisses >= 2) {
            const cohort = await (await import('../models')).Cohort.findByPk(session.cohort_id);
            await sendAbsenceAlert({
              enrollmentName: enrollment.full_name,
              enrollmentEmail: enrollment.email,
              enrollmentCompany: enrollment.company,
              cohortName: cohort?.name || 'Unknown Cohort',
              consecutiveMisses,
              missedSessions: missedTitles,
            }).catch((err: any) => console.error(`[Scheduler] Absence alert failed for ${enrollment.full_name}:`, err.message));
          }
        }

        if (!sessionEmailOff && absentees.length > 0) {
          console.log(`[Scheduler] Session ${session.session_number}: ${absentees.length} absent, recap emails sent`);
        }

        // Recompute readiness scores for all active enrollments in this cohort
        await computeAllReadinessScores(session.cohort_id).catch((err: any) =>
          console.error(`[Scheduler] Readiness recompute failed for cohort ${session.cohort_id}:`, err.message)
        );
        console.log(`[Scheduler] Readiness scores recomputed for cohort ${session.cohort_id}`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Session lifecycle error:', err.message);
    });
  });

  console.log('[Scheduler] Accelerator: session reminders every 30 min (24h + 1h before)');
  console.log('[Scheduler] Accelerator: session lifecycle (live/completed) every 5 min');
  console.log('[Scheduler] Accelerator: post-session absence detection + readiness recompute');

  // Session Recordings — poll Drive for a completed session's Meet recording
  // and ingest it into that session's Room as a downloadable resource.
  // Proven on the July 2026 pilot cohort (per the staged rollout plan) and
  // widened to every cohort going forward — no more cohort_id filter.
  // Bounded retry: only sessions completed in the last 7 days are considered,
  // then we give up automatically and fall back to the existing manual
  // PATCH .../sessions/:id { recording_url } path.
  cron.schedule('12,42 * * * *', () => {
    instrumentCronJob('SessionRecordingIngest', async () => {
      const candidates = await LiveSession.findAll({
        where: {
          status: 'completed',
          session_date: { [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) },
        },
      });
      // One at a time — a multi-hundred-MB stream-to-disk download alongside
      // every other cron in this same 512MB-heap process is not something to
      // run concurrently.
      for (const session of candidates) {
        try {
          const result = await ingestRecordingForSession(session);
          if (result.status === 'ingested') {
            console.log(`[Scheduler] Recording ingested for session ${session.session_number} "${session.title}"`);
          }
        } catch (err: any) {
          console.error(`[Scheduler] Recording ingest failed for session ${session.id}:`, err.message);
        }

        // Class Notes — snapshot the standalone teaching deck into the Room.
        // Independent of the recording above ON PURPOSE: Sessions 1-4 were
        // taught on Google Meet and have no recoverable video at all, so notes
        // must not be conditional on a recording existing. Cheap (renders HTML,
        // no download) and idempotent, so it is safe on every sweep.
        try {
          const notes = await attachClassNotesForSession(session);
          if (notes.status === 'attached') {
            console.log(`[Scheduler] Class Notes attached for session ${session.session_number} "${session.title}"`);
          }
        } catch (err: any) {
          console.error(`[Scheduler] Class Notes failed for session ${session.id}:`, err.message);
        }
      }

      // Same sweep, for general Room bookings (the "+ Book a session" flow) —
      // Zoom-only, and excludes class-session-derived bookings (owned by the
      // loop above). "Completed" here means the booking's own scheduled end
      // has passed, not that a host clicked Complete — that's a manual,
      // easily-forgotten step this shouldn't depend on. Always-open
      // persistent video rooms are swept separately below (no "completed"
      // state applies to them).
      const bookingCandidates = await RoomBooking.findAll({
        where: {
          meeting_provider: 'zoom',
          related_live_session_id: null,
          google_event_id: { [Op.ne]: null },
          end_at: {
            [Op.gte]: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
            [Op.lte]: new Date(),
          },
          state: { [Op.notIn]: ['cancelled', 'draft', 'pending_approval'] },
        },
      });
      for (const booking of bookingCandidates) {
        try {
          const result = await ingestRecordingForBooking(booking);
          if (result.status === 'ingested') {
            console.log(`[Scheduler] Recording ingested for booking ${booking.id} "${booking.title}"`);
          }
        } catch (err: any) {
          console.error(`[Scheduler] Recording ingest failed for booking ${booking.id}:`, err.message);
        }
      }

      // Same sweep, for always-open persistent video Rooms (e.g. a cohort's
      // main class room — is_video + always_open). No "completed" state to
      // filter on here (the room never closes), so this just re-scans a
      // 7-day recordings window per room every tick — bounded work since
      // there are only ever a handful of these rooms, unlike bookings/sessions.
      // Found live 2026-08-05: a cohort's actual teaching happens in one of
      // these, not a scheduled LiveSession, so this sweep exists to cover
      // real classes, not just drop-in social use.
      const alwaysOpenRooms = await CommunityRoom.findAll({
        where: { is_video: true, always_open: true, meeting_link: { [Op.ne]: null } },
      });
      const from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const to = new Date(Date.now() + 1 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      for (const room of alwaysOpenRooms) {
        const meetingId = extractZoomMeetingId(room.meeting_link);
        if (!meetingId) continue;
        try {
          const instances = await findRecordingInstancesByMeetingId(meetingId, from, to, room.name);
          for (const instance of instances) {
            const result = await ingestRecordingForRoom(room, instance.uuid, instance.match);
            if (result.status === 'ingested') {
              console.log(`[Scheduler] Recording ingested for room ${room.id} "${room.name}" (instance ${instance.uuid})`);
            }
          }
        } catch (err: any) {
          console.error(`[Scheduler] Recording ingest failed for room ${room.id}:`, err.message);
        }
      }
      // WL9.4: same-night Weekly Live handoff (video + transcript to the team). Its own flag
      // (WEEKLY_LIVE_HANDOFF_ENABLED, off by default) and its own failure handling; it never blocks ingest.
      await import('./weeklyLive/handoff/handoffJob')
        .then((m) => m.runHandoff())
        .catch((err: unknown) => console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.handoff.sweep_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' })));
    }).catch((err: any) => {
      console.error('[Scheduler] Session recording ingest error:', err.message);
    });
  });
  console.log('[Scheduler] Accelerator: session + room-booking + always-open-room recording ingestion every 30 min');

  // ── Alumni Lifecycle Processor (daily 6 AM CT / 11 UTC) ──────────────
  const { detectInactiveLeads, detectReengagementComplete } = require('./campaignLifecycleService');

  cron.schedule('0 11 * * *', () => {
    instrumentCronJob('AlumniLifecycleProcessor', async () => {
      await detectInactiveLeads();
      await detectReengagementComplete();
    }).catch((err: any) => {
      console.error('[Scheduler] Alumni lifecycle error:', err.message);
    });
  });

  console.log('[Scheduler] Alumni: lifecycle processor daily at 6 AM CT (11 UTC)');

  // ── Hot Lead Escalation (every 15 min, weekdays 9AM-5PM CT) ─────────────
  // Maya calls within ~15 min of interest. Max 50 calls/day. Newest first.
  cron.schedule('3,18,33,48 14-22 * * 1-5', () => {
    instrumentCronJob('HotLeadEscalation', async () => {
      // Daily cap: max 50 calls per day
      const settingsSvc = require('./settingsService');
      const todayStr = new Date().toISOString().slice(0, 10);
      const lastDate = await settingsSvc.getSetting('hot_lead_calls_date');
      let callsToday = parseInt(await settingsSvc.getSetting('hot_lead_calls_today') || '0', 10);
      if (lastDate !== todayStr) {
        callsToday = 0;
        await settingsSvc.setSetting('hot_lead_calls_date', todayStr);
        await settingsSvc.setSetting('hot_lead_calls_today', '0');
      }
      if (callsToday >= 100) {
        console.log(`[HotLead] Daily cap reached (${callsToday}/100)`);
        return;
      }
      const remaining = 100 - callsToday;
      const perCycle = 5; // Max 5 calls per 15-min cycle to spread throughout the day

      // Find hot leads — prioritize newest engagement, cap by per-cycle limit
      const [hotLeads] = await sequelize.query(`
        SELECT DISTINCT sub.lead_id, l.name, l.email, l.phone,
          l.company as lead_company, l.title as lead_title,
          cl_camp.campaign_id as active_campaign_id, c.name as campaign_name
        FROM (
          SELECT lead_id FROM interaction_outcomes
          WHERE outcome = 'opened'
          GROUP BY lead_id HAVING COUNT(*) >= 2
          UNION
          SELECT DISTINCT lead_id FROM interaction_outcomes WHERE outcome = 'clicked'
        ) sub
        JOIN leads l ON l.id = sub.lead_id
        LEFT JOIN campaign_leads cl_camp ON cl_camp.lead_id = sub.lead_id AND cl_camp.status = 'active'
        LEFT JOIN campaigns c ON c.id = cl_camp.campaign_id
        WHERE l.lead_temperature IS DISTINCT FROM 'hot'
          AND NOT EXISTS (
            SELECT 1 FROM communication_logs comm
            WHERE comm.lead_id = sub.lead_id
            AND comm.channel = 'voice'
            AND comm.metadata->>'trigger' = 'hot_lead_escalation'
          )
          AND NOT EXISTS (
            SELECT 1 FROM campaign_leads cl_ali
            JOIN campaigns c_ali ON c_ali.id = cl_ali.campaign_id
            WHERE cl_ali.lead_id = sub.lead_id
            AND c_ali.type = 'executive_outreach'
            AND cl_ali.enrolled_at > NOW() - interval '48 hours'
          )
        ORDER BY sub.lead_id DESC
        LIMIT ${Math.min(perCycle, remaining)}
      `);

      if ((hotLeads as any[]).length === 0) return;

      console.log(`[HotLead] Found ${(hotLeads as any[]).length} hot leads for outreach (${callsToday}/50 today)`);

      const { triggerVoiceCall } = require('./synthflowService');
      const { logCommunication } = require('./communicationLogService');
      const Lead = require('../models').Lead;
      const CampaignLead = require('../models').CampaignLead;
      const strategyCampaignId = '673d0ddf-78fc-44ab-b25e-858ef322d335'; // Strategy Call Readiness

      let called = 0;
      for (const lead of hotLeads as any[]) {
        try {
          // Mark lead as hot (with temperature history)
          const { classifyLeadManual } = require('./leadClassificationService');
          await classifyLeadManual(lead.lead_id, 'hot', 'system:hot_lead_escalation').catch(() => {
            // Fallback to direct update if classifyLeadManual fails
            Lead.update({ lead_temperature: 'hot' }, { where: { id: lead.lead_id } });
          });

          // Skip voice call if no phone — still mark as hot
          if (!lead.phone) {
            console.log(`[HotLead] Marked ${redactForLogs(lead.name)} as hot (no phone — email-only lead)`);
            continue;
          }

          // OH1 security audit (2026-11-17): this path dialed cold-outreach leads with NO
          // consent check and no off switch of its own; only ENABLE_VOICE_CALLS=false had
          // kept it silent. Turning calls on for the Open House campaign would have started
          // it. It now dials only when (a) the system setting hot_lead_voice_enabled is
          // 'true' (absent = off) and (b) the same send gate as every campaign (consent,
          // suppression, kill switch) allows a voice call to this lead. The lead is still
          // marked hot above; only the call is withheld.
          {
            const voiceOn = String(await settingsSvc.getSetting('hot_lead_voice_enabled') || '').replace(/"/g, '') === 'true';
            if (!voiceOn) {
              console.log(`[HotLead] Marked ${redactForLogs(lead.name)} as hot; call withheld (hot_lead_voice_enabled is off)`);
              continue;
            }
            // Stop guard (R4 stop A): the lead is still marked hot; no prompt is built, no call.
            if (await heldBySendStop('hot_lead_call', 'A', { lead_id: lead.lead_id })) continue;
            const gate = await evaluateSend({ leadId: lead.lead_id, channel: 'voice' as SendChannel, toPhone: lead.phone, source: 'scheduler' });
            if (!gate.allowed) {
              console.log(`[HotLead] Marked ${redactForLogs(lead.name)} as hot; call blocked by send gate (${gate.blockedReason})`);
              continue;
            }
          }

          // Skip if Ali emailed this lead in the last 48 hours (Maya/Ali coordination)
          try {
            const [recentAliEmail] = await sequelize.query(`
              SELECT 1 FROM scheduled_emails se
              JOIN campaigns c ON c.id = se.campaign_id
              WHERE c.type = 'executive_outreach'
                AND se.lead_id = :leadId
                AND se.status = 'sent'
                AND se.sent_at > NOW() - interval '48 hours'
              LIMIT 1
            `, { replacements: { leadId: lead.lead_id }, type: QueryTypes.SELECT }) as any[];
            if (recentAliEmail) {
              console.log(`[HotLead] Skipping ${redactForLogs(lead.name)} — Ali emailed in last 48h (Maya/Ali coordination)`);
              continue;
            }
          } catch { /* non-critical — proceed with call if check fails */ }

          // Build campaign-aware prompt for Maya
          const firstName = (lead.name || '').split(' ')[0];
          const isAlumni = (lead.campaign_name || '').includes('Alumni');
          const isCold = (lead.campaign_name || '').includes('Cold Outbound');

          // Check if Ali personally emailed this lead (executive_outreach campaign)
          let aliEmailedThisLead = false;
          try {
            const [aliCheck] = await sequelize.query(`
              SELECT 1 FROM campaign_leads cl JOIN campaigns c ON c.id = cl.campaign_id
              WHERE cl.lead_id = :leadId AND c.type = 'executive_outreach' LIMIT 1
            `, { replacements: { leadId: lead.lead_id }, type: QueryTypes.SELECT }) as any[];
            aliEmailedThisLead = !!aliCheck;
          } catch { /* non-critical */ }

          const companyInfo = lead.lead_company ? ` at ${lead.lead_company}` : '';
          const titleInfo = lead.lead_title ? ` (${lead.lead_title})` : '';

          const campaignContext = aliEmailedThisLead
            ? `${lead.name}${titleInfo} works${companyInfo}. Ali Muwwakkil, our Managing Director, personally emailed them a few days ago because they showed strong interest in the program. They have not replied to Ali's email yet. You are following up on Ali's behalf.`
            : isAlumni
            ? `${lead.name} is a Colaberry alumni who is part of the Alumni AI Champion program. They were reached out to about helping others in their network get into AI leadership training through the referral program. They have been opening and engaging with emails about the Alumni AI Champion program.`
            : isCold
            ? `${lead.name}${titleInfo} works${companyInfo}. They received cold outreach emails about the Enterprise AI Leadership Accelerator — a 3-week program to build and deploy real AI systems. They opened multiple emails showing strong interest in AI systems and leadership.`
            : `${lead.name} showed interest in the Colaberry Enterprise AI Leadership Accelerator program.`;

          const coldOpening = lead.lead_company
            ? `Hi ${firstName}, this is Maya from Colaberry Enterprise AI. I noticed that someone from ${lead.lead_company} has been engaging with our content about building AI systems and I wanted to reach out personally to see how we can help your team.`
            : `Hi ${firstName}, this is Maya from Colaberry Enterprise AI. I saw that you showed some interest in our content about building AI systems and I wanted to reach out personally to see if I can answer any questions.`;

          const aliOpening = `Hi ${firstName}, this is Maya from Colaberry Enterprise AI. I'm calling because Ali Muwwakkil, our Managing Director, personally reached out to you recently about our AI Leadership program. He asked me to follow up and see if you had any questions or if there's a good time to connect.`;

          const openingLine = aliEmailedThisLead
            ? aliOpening
            : isAlumni
            ? `Hi ${firstName}, this is Maya from Colaberry. I noticed you have been engaging with our Alumni AI Champion program and I wanted to reach out personally to see if you had any questions about the referral program or how you can help others in your network get into AI leadership.`
            : coldOpening;

          const talkingPoints = isAlumni
            ? [
              '- Ask if they have any questions about the Alumni AI Champion referral program',
              '- The referral program helps them recommend colleagues and people in their network for AI leadership training',
              '- As a Colaberry alumni, they understand the value of the training and are well positioned to identify people who would benefit',
              '- Next cohort starts April 14th with limited seats',
              '- Ask if they know anyone who might benefit from learning to build and deploy AI systems',
              '- Offer to schedule a 30-minute strategy call with the Business Development team to discuss the referral program in detail',
            ]
            : [
              '- Ask what caught their attention or what challenges they are facing with AI in their organization',
              '- The program helps data professionals and leaders build and deploy real AI systems in 3 weeks',
              '- Next cohort starts April 14th with limited seats available',
              '- Companies can sponsor their teams for corporate training',
              '- Offer to schedule a 30-minute strategy call with the Business Development team to discuss how the program can help their team',
            ];

          const prompt = [
            'You are Maya, the AI Admissions Director for the Colaberry Enterprise AI Leadership Accelerator.',
            '',
            `LEAD CONTEXT: ${campaignContext}`,
            `CAMPAIGN: ${lead.campaign_name || 'Unknown'}`,
            '',
            `Be warm, conversational, and professional. Start by saying "${openingLine}"`,
            '',
            'Your goal is to schedule a 30-minute strategy call between them and our Business Development team.',
            '',
            'Key talking points:',
            ...talkingPoints,
            '',
            'If they agree to schedule a call, say "Great, I will send you a link to book a 30-minute strategy call with our Business Development team."',
            'If they are not interested right now, thank them warmly and let them know they can reach out anytime.',
            'Keep the call conversational. Do not rush.',
          ].join('\n');

          // Normalize phone: strip non-digits, prepend +1 if 10 digits
          let phone = (lead.phone || '').replace(/[^0-9]/g, '');
          if (phone.length === 10) phone = '+1' + phone;
          else if (phone.length === 11 && phone.startsWith('1')) phone = '+' + phone;
          else if (!phone.startsWith('+')) phone = '+' + phone;

          // Stop guard (R4 stop B): immediately before the dial; no call counted.
          if (await heldBySendStop('hot_lead_call', 'B', { lead_id: lead.lead_id })) continue;
          const result = await triggerVoiceCall({
            name: lead.name,
            phone,
            callType: 'interest',
            prompt,
            context: {
              lead_name: lead.name,
              lead_email: lead.email,
              step_goal: 'Book 30-min strategy call with Business Development team',
            },
          });

          if (result.success && !result.data?.skipped) {
            called++;
            // Log the call under the lead's active campaign
            await logCommunication({
              lead_id: lead.lead_id,
              campaign_id: lead.active_campaign_id || null,
              channel: 'voice',
              direction: 'outbound',
              delivery_mode: 'live',
              status: 'sent',
              to_address: lead.phone,
              subject: 'Hot lead interest call — schedule 30-min BD strategy call',
              provider: 'synthflow',
              provider_message_id: result.data?.call_id || null,
              metadata: {
                trigger: 'hot_lead_escalation',
                lead_temperature: 'hot',
                campaign_name: lead.campaign_name || 'unknown',
                previous_campaign_id: lead.active_campaign_id || null,
                goal: 'Book 30-min strategy call with Business Development team',
              },
            }).catch(() => {});
            console.log(`[HotLead] 📞 Called ${redactForLogs(lead.name)} (${redactForLogs(lead.phone)})`);
            callsToday++;
            await settingsSvc.setSetting('hot_lead_calls_today', String(callsToday));
          }
        } catch (err: any) {
          console.warn(`[HotLead] Failed to call ${redactForLogs(lead.name)}: ${err.message}`);
        }

        // 60s between calls — spread calls throughout the cycle
        await new Promise((r) => setTimeout(r, 60000));
      }

      if (called > 0) {
        console.log(`[HotLead] Made ${called} calls (${callsToday}/50 today)`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Hot lead escalation error:', err.message);
    });
  });
  console.log('[Scheduler] Hot lead escalation: every 15 min (50/day cap, newest first)');

  // ── Ali Personal Outreach (hourly during business hours, weekdays) ────────
  // Sends personalized emails FROM ali@colaberry.com to high-intent leads.
  // No auto-reply — Ali handles all responses personally.
  cron.schedule('20 14-22 * * 1-5', () => { // :20 past each hour, 9AM-5PM CT
    instrumentCronJob('AliPersonalOutreach', async () => {
      const { runAliPersonalOutreach } = require('./aliPersonalOutreachService');
      await runAliPersonalOutreach();
    }).catch((err: any) => {
      console.error('[Scheduler] Ali personal outreach error:', err.message);
    });
  });
  console.log('[Scheduler] Ali personal outreach: hourly during business hours (max 10/day)');

  // ── Cold Outbound Phase Graduation (daily at 7 AM CT = 12:00 UTC) ─────────
  // Checks leads who completed Phase 1 or Phase 2 and auto-enrolls them in the next phase
  // based on engagement criteria (opens, clicks).
  cron.schedule('0 12 * * *', () => {
    instrumentCronJob('ColdOutboundPhaseGraduation', async () => {
      await checkPhaseGraduation();
    }).catch((err: any) => {
      console.error('[Scheduler] Phase graduation error:', err.message);
    });
  });
  console.log('[Scheduler] Cold outbound phase graduation: daily at 7 AM CT (12:00 UTC)');

  // ── Autonomous Ramp Evaluator (8 AM CT weekdays = 13:00 UTC Mon-Fri) ──
  const { runRampEvaluator } = require('./autonomousRampService');

  cron.schedule('0 13 * * 1-5', () => {
    instrumentCronJob('AutonomousRampEvaluator', async () => {
      await runRampEvaluator();
    }).catch((err: any) => {
      console.error('[Scheduler] Autonomous ramp evaluator error:', err.message);
    });
  });
  console.log('[Scheduler] Autonomous ramp evaluator: 8 AM CT weekdays (13:00 UTC Mon-Fri)');

  // ── Campaign Evolution Engine (every 4 hours) ─────────────────────────
  const { runEvolutionEngine } = require('./campaignEvolutionService');

  cron.schedule('0 */4 * * *', () => {
    instrumentCronJob('CampaignEvolutionEngine', async () => {
      await runEvolutionEngine();
    }).catch((err: any) => {
      console.error('[Scheduler] Campaign evolution engine error:', err.message);
    });
  });
  console.log('[Scheduler] Campaign evolution engine: every 4 hours');

  // ── Comprehensive System Health Monitor (every 15 min on weekdays) ──────────
  // Covers: campaigns, sequences, scheduler, DB, memory, email delivery, APIs, nginx
  // Suppress alerts for first 5 min after startup (avoids spam during deploys/restarts)
  let lastHealthAlertAt = Date.now();

  cron.schedule('3,18,33,48 * * * 1-5', () => {
    instrumentCronJob('SystemHealthMonitor', async () => {
      const nowCT = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' }));
      const hour = nowCT.getHours();
      if (hour < 7 || hour >= 18) return; // Extended window: 7AM-6PM CT

      const { runFullSystemHealthCheck, formatHealthReportText } = require('./systemHealthService');
      const report = await runFullSystemHealthCheck();

      const issues = report.checks.filter((c: any) => c.severity !== 'ok');
      const criticals = report.checks.filter((c: any) => c.severity === 'critical');
      const autoFixed = report.checks.filter((c: any) => c.autoFixed);

      if (issues.length === 0) {
        console.log(`[SystemHealth] ✓ All ${report.checks.length} checks passed (${report.duration_ms}ms)`);
        return;
      }

      // Log all issues
      for (const check of issues) {
        const icon = check.severity === 'critical' ? '🔴' : '🟡';
        console.warn(`[SystemHealth] ${icon} ${check.name}: ${check.detail}`);
        if (check.autoFixed) console.log(`[SystemHealth] ✅ Auto-fixed: ${check.autoFixed}`);
      }

      // Alert on critical issues or auto-fixes
      const shouldAlert = criticals.length > 0 || autoFixed.length > 0;
      if (!shouldAlert) return;

      const timeSinceLastAlert = Date.now() - lastHealthAlertAt;
      const twoHoursMs = 2 * 60 * 60 * 1000;

      if (timeSinceLastAlert <= twoHoursMs) {
        console.log(`[SystemHealth] Alert suppressed (last alert ${Math.round(timeSinceLastAlert / 60000)}m ago, cooldown: 120m)`);
        return;
      }

      lastHealthAlertAt = Date.now();
      const reportText = formatHealthReportText(report);

      // Build Cory's voice prompt with full context
      const alertPrompt = [
        'You are Cory, the AI operations manager for the Colaberry Enterprise AI Leadership Accelerator platform.',
        'You are calling Ali, the system owner, to report on system health issues detected by the automated monitoring system.',
        'Be concise, professional, and direct. Start by saying "Hi Ali, this is Cory, your AI operations manager. I\'m calling because the system health monitor flagged some issues that need your attention."',
        '',
        reportText,
        '',
        'After explaining the situation, ask if Ali has any questions or wants you to take any specific action.',
        'If asked about the system, provide details based on what you know from the health report. If asked something you do not know, say so honestly.',
        'At the end of the call, let Ali know you are also sending a summary email with all the details to ali@colaberry.com.',
      ].join('\n');

      // Check if Synthflow itself is one of the critical issues — if so, skip voice call
      const synthflowDown = criticals.some((c: any) => c.name === 'synthflow_api');

      // Voice call (skip if Synthflow is the problem — can't call about being unable to call)
      if (env.adminAlertPhone && !synthflowDown) {
        try {
          const { triggerVoiceCall } = require('./synthflowService');
          const result = await triggerVoiceCall({
            name: 'Ali',
            phone: env.adminAlertPhone,
            callType: 'interest',
            prompt: alertPrompt,
            context: {
              lead_name: 'Ali',
              step_goal: `System health alert: ${criticals.length} critical, ${issues.length - criticals.length} warning`,
            },
          });
          if (result.success) {
            console.log(`[SystemHealth] 📞 Alert call initiated to ${env.adminAlertPhone}`);
          } else {
            console.error(`[SystemHealth] Alert call failed: ${result.error}`);
          }
        } catch (callErr: any) {
          console.error(`[SystemHealth] Failed to initiate alert call: ${callErr.message}`);
        }
      } else if (synthflowDown) {
        console.warn(`[SystemHealth] ⚠️ Synthflow is down — cannot call Ali. Email-only alert.`);
      }

      // Email (always — written record + critical fallback when voice is down)
      try {
        const { sendAlertEmail } = require('./emailService');
        const emailSubject = criticals.length > 0
          ? `🔴 System Health Alert: ${criticals.length} critical issue(s)`
          : `🟡 System Health Update: ${autoFixed.length} auto-fix(es) applied`;
        await sendAlertEmail('ali@colaberry.com', {
          type: 'system_health',
          severity: criticals.length > 0 ? 9 : 5,
          title: emailSubject,
          description: reportText,
          impact_area: 'System Operations',
          source_type: 'SystemHealthMonitor',
          urgency: criticals.length > 0 ? 'critical' : 'medium',
          created_at: new Date(),
        });
        console.log(`[SystemHealth] 📧 Alert email sent to ali@colaberry.com`);
      } catch (emailErr: any) {
        console.error(`[SystemHealth] Alert email failed: ${emailErr.message}`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] System health monitor error:', err.message);
    });
  });
  console.log('[Scheduler] System health monitor: every 15 min (weekdays 7AM-6PM CT, Cory voice + email alerts)');

  // ── Cron Job Health Monitor (BC #10099862873 P0, every 15 min, 24/7) ───────
  // Extends alerting beyond the single scheduler-heartbeat special case above
  // to every cron-triggered AiAgent: error-rate spikes and missed-runs, using
  // run/error data instrumentCronJob() already collects. Runs 24/7 (unlike the
  // business-hours health monitor) since a silently-failing job doesn't wait
  // for business hours to matter. Not itself business-critical enough to run
  // through instrumentCronJob's AiAgent lookup — it's a monitor over the
  // registry, not a registry entry.
  cron.schedule('10,25,40,55 * * * *', () => {
    const { checkAllCronJobHealth } = require('./cronHealthAlertService');
    checkAllCronJobHealth().catch((err: any) => {
      console.error('[CronHealthAlert] Cron job health check error:', err.message);
    });
  });
  console.log('[Scheduler] Cron job health monitor: every 15 min (24/7, error-rate + missed-run alerts)');

  // ── Dashboard Threshold Watcher (BC #10099862873 P1, every 15 min, 24/7) ───
  // Converts the Trust Center + Ingest Logs dashboards from pull-only to
  // push-alerts, reusing their existing computed data (no new dashboard logic).
  cron.schedule('12,27,42,57 * * * *', () => {
    const { checkDashboardThresholds } = require('./dashboardThresholdWatcherService');
    checkDashboardThresholds().catch((err: any) => {
      console.error('[DashboardThresholdWatcher] Dashboard threshold check error:', err.message);
    });
  });
  console.log('[Scheduler] Dashboard threshold watcher: every 15 min (24/7, Trust Center + Ingest Logs)');

  // ── Error-Class Spike Watcher (BC #10099862873 P1, every 15 min, 24/7) ─────
  // Evaluates the classified ai_events rows now emitted by auth middleware +
  // apollo/ghl/basecamp/synthflow wrappers for a failure-rate spike per event
  // type, and alerts through the shared alert service.
  cron.schedule('13,28,43,58 * * * *', () => {
    const { checkErrorClassSpikes } = require('./errorSpikeAlertService');
    checkErrorClassSpikes().catch((err: any) => {
      console.error('[ErrorSpikeAlert] Error-class spike check error:', err.message);
    });
  });
  console.log('[Scheduler] Error-class spike watcher: every 15 min (24/7, auth + external API failure spikes)');

  // ── Build-log -> social drafter (BC #9985689786, weekly, Mon 6AM CT = 11:00 UTC) ──
  // Scans completed Tier-A build weeks and AI-drafts a #Colaberry post per
  // project/week. Draft-only — never auto-posts (see buildLogDraftService.ts).
  cron.schedule('0 11 * * 1', () => {
    instrumentCronJob('BuildLogDraftGenerator', async () => {
      const { generateBuildLogDraftsForCompletedWeeks } = require('./buildLogDraftService');
      const result = await generateBuildLogDraftsForCompletedWeeks();
      console.log(`[BuildLogDraft] scanned=${result.scanned} drafted=${result.drafted} skipped=${result.skipped} failed=${result.failed}`);
    }).catch((err: any) => {
      console.error('[Scheduler] Build-log draft generator error:', err.message);
    });
  });
  console.log('[Scheduler] Build-log social drafter: weekly Mon 6AM CT (11:00 UTC)');

  // ── Cold Outbound startup reactivation ──────────────────────────────
  // Cold Outbound reverts to draft on container restart — fix on startup
  (async () => {
    try {
      const coldOutbound = await Campaign.findOne({ where: { name: { [Op.like]: '%Cold Outbound%' } } });
      if (coldOutbound && (coldOutbound as any).status === 'draft') {
        await (coldOutbound as any).update({ status: 'active' });
        console.log('[Scheduler] Cold Outbound was in draft — auto-reactivated on startup');
      }
    } catch (err: any) {
      console.error('[Scheduler] Cold Outbound startup check failed:', err.message);
    }
  })();

  // AI Operations Layer scheduler (async — reads schedules from governance DB)
  const { startAIOpsScheduler } = require('./aiOpsScheduler');
  startAIOpsScheduler().catch((err: any) => {
    console.error('[Scheduler] AI Ops scheduler startup error:', err.message);
  });

  // Autonomous ingest insights — regenerate suggestion cards every 6 hours.
  // Never auto-applies; an admin must click Apply unless AUTONOMOUS_AUTOAPPLY=true.
  cron.schedule('0 */6 * * *', () => {
    instrumentCronJob('AutonomousIngestInsights', async () => {
      const { runInsightsJob } = require('../jobs/autonomousIngestInsights');
      await runInsightsJob();
    }).catch((err: any) => {
      console.error('[Scheduler] Autonomous ingest insights error:', err?.message);
    });
  });

  // Anthropic content watcher — nightly at 02:00 UTC.
  // Fetches all anthropic_content_registry rows, content-hashes each URL,
  // and flags changed rows for L2 Change Detection Engine (Week 3).
  cron.schedule('0 2 * * *', () => {
    instrumentCronJob('AnthropicContentWatcher', async () => {
      const { runContentWatcher } = require('./anthropicContentWatcher');
      const result = await runContentWatcher();
      console.log(`[Scheduler] AnthropicContentWatcher: checked=${result.checked} changed=${result.changed} errors=${result.errors}`);
    }).catch((err: any) => {
      console.error('[Scheduler] Anthropic content watcher error:', err.message);
    });
  });
  console.log('[Scheduler] Anthropic content watcher: nightly at 02:00 UTC');

  // Anthropic change detector (L2) — nightly at 02:30 UTC.
  // Reads rows flagged by L1 (change_detected=true), writes to anthropic_change_events,
  // then clears the flag so the next L1 run starts clean.
  cron.schedule('30 2 * * *', () => {
    instrumentCronJob('AnthropicChangeDetector', async () => {
      const { runChangeDetector } = require('./anthropicChangeDetector');
      const result = await runChangeDetector();
      console.log(`[Scheduler] AnthropicChangeDetector: processed=${result.processed} skipped=${result.skipped} errors=${result.errors}`);
    }).catch((err: any) => {
      console.error('[Scheduler] Anthropic change detector error:', err.message);
    });
  });
  console.log('[Scheduler] Anthropic change detector: nightly at 02:30 UTC');

  // Anthropic curriculum impact agent (L3) — nightly at 03:00 UTC.
  // Scores unscored change events via gpt-4o-mini, updates severity column,
  // and emails Ali for any events scoring 7+.
  cron.schedule('0 3 * * *', () => {
    instrumentCronJob('AnthropicCurriculumImpactAgent', async () => {
      const { runCurriculumImpactAgent } = require('./anthropicCurriculumImpactAgent');
      const result = await runCurriculumImpactAgent();
      console.log(`[Scheduler] AnthropicCurriculumImpactAgent: scored=${result.scored} alerted=${result.alerted} errors=${result.errors}`);
    }).catch((err: any) => {
      console.error('[Scheduler] Anthropic curriculum impact agent error:', err.message);
    });
  });
  console.log('[Scheduler] Anthropic curriculum impact agent: nightly at 03:00 UTC');

  // Anthropic catalog scraper (course rows) — weekly, Monday 01:45 UTC.
  // Scrapes each tracked course page's outline (curriculum_course_links where
  // provider='skilljar'), diffs the SHA-256 against anthropic_content_registry,
  // and flags change_detected on any course whose outline or link shifted. Runs
  // before the 02:00 content watcher and 02:30 L2 detector so that night's
  // detector + 03:00 L3 impact agent pick up the flagged course rows in the same
  // cycle. Falls back to the hardcoded KNOWN_CATALOG when curriculum_course_links
  // is unavailable, so a scrape/DB failure never leaves course links unwatched.
  cron.schedule('45 1 * * 1', () => {
    instrumentCronJob('AnthropicCatalogScraper', async () => {
      const { runCatalogScraper } = require('./anthropicCatalogScraper');
      const result = await runCatalogScraper();
      console.log(`[Scheduler] AnthropicCatalogScraper: source=${result.source} found=${result.courses_found} created=${result.created} updated=${result.updated} unchanged=${result.unchanged} errors=${result.errors} outlines_missing=${result.outlines_missing} healthy=${result.healthy}`);
      if (!result.healthy) {
        // Loud on the scheduler's own surface too. The weekly job used to print a
        // tidy line whether or not it had read anything.
        console.error(`[Scheduler] AnthropicCatalogScraper UNHEALTHY: ${result.outlines_missing} of ${result.courses_found} courses produced no outline. Curriculum changes are NOT being detected.`);
      }
    }).catch((err: any) => {
      console.error('[Scheduler] Anthropic catalog scraper error:', err.message);
    });
  });
  console.log('[Scheduler] Anthropic catalog scraper: weekly Monday 01:45 UTC');

  // Family Command Center daily + weekly: moved to host crontab on the VPS using
  // /opt/colaberry-accelerator/scripts/cron-env-wrapper.sh (CC-20260609-em4f).
  // Rationale: the raw .js script files in backend/src/scripts/ are NOT copied
  // into the runtime container image by the Dockerfile, so the prior in-container
  // execFile() approach failed with ENOENT every time. The host crontab pattern
  // (already used by ~20 other recurring jobs) sees the .js files directly,
  // probes the BC token live against CCPP via the wrapper, and survives container
  // rebuilds. Crontab entries to register on the VPS:
  //   0 11 * * * (every day, 6 AM CT)        -> sendFamilyCommandCenterDaily.js
  //   0 13 * * 1 (Monday, 8 AM CT)           -> sendFamilyCommandCenterDaily.js --weekly

  // ── Portfolio GitHub Sync Agent (daily 2:15 AM UTC) ──────────────────────────
  // Batch-syncs GitHub activity (commits_last_7d, open_prs, total_stars,
  // contribution_graph_json) for every active enrollment with a connected repo.
  // Webhook-triggered syncs already handle push events in real time; this job
  // is the fallback that catches students who haven't pushed recently or whose
  // webhooks missed. Each student's sync failure is isolated — one error does
  // not abort the others.
  cron.schedule('15 2 * * *', () => {
    instrumentCronJob('PortfolioGitHubSyncAgent', async () => {
      const { syncAllActiveStudentGitHubActivity } = await import('./githubIntegrationService');
      const result = await syncAllActiveStudentGitHubActivity();
      console.log(JSON.stringify({
        level: 'info',
        service: 'backend',
        event: 'portfolio_github_sync_complete',
        outcome: 'success',
        context: result,
      }));
    }).catch((err: any) => {
      console.error('[Scheduler] Portfolio GitHub sync error:', err.message);
    });
  });
  console.log('[Scheduler] Portfolio GitHub sync agent: daily at 02:15 UTC');

  // ── Architect Evaluation Agent (weekly, Saturday 06:00 UTC) ──────────────────
  // Evaluates each active student's project progress using ProjectDna +
  // StudentGithubActivity + lesson completion. Upserts one row per
  // (enrollment_id, week_number) in architect_evaluations — safe to re-run.
  cron.schedule('0 6 * * 6', () => {
    instrumentCronJob('ArchitectEvaluationAgent', async () => {
      const { runArchitectEvaluationAgent } = await import('./agents/architectEvaluationAgent');
      const result = await runArchitectEvaluationAgent();
      console.log(JSON.stringify({
        level: 'info',
        service: 'backend',
        event: 'architect_evaluation_batch_complete',
        outcome: result.errors === 0 ? 'success' : 'partial',
        context: result,
      }));
    }).catch((err: any) => {
      console.error('[Scheduler] Architect evaluation error:', err.message);
    });
  });
  console.log('[Scheduler] Architect evaluation agent: weekly Saturday at 06:00 UTC');

  // ── Community Digest (daily, 08:00 UTC) ──────────────────────────────────────
  // Deduped per (member, date) via CommunityDigestLog — safe to re-run; a
  // second fire the same day is a no-op for every member already sent.
  cron.schedule('0 8 * * *', () => {
    instrumentCronJob('CommunityDigest', async () => {
      const { runDailyDigest } = await import('./communityDigestService');
      const result = await runDailyDigest();
      console.log(JSON.stringify({
        level: 'info',
        service: 'backend',
        event: 'community_digest_batch_complete',
        outcome: result.errors === 0 ? 'success' : 'partial',
        context: result,
      }));
    }).catch((err: any) => {
      console.error('[Scheduler] Community digest error:', err.message);
    });
  });
  console.log('[Scheduler] Community digest: daily at 08:00 UTC');
  // Last on purpose: a line added here shifts no other timer's line in timerScan.ts.
  void import('./scheduling/paysimpleChargeLedgerSchedule').then((m) => m.registerPaysimpleChargeLedgerSync());
  void import('./scheduling/marketplaceContentPurgeCrons').then((m) => m.registerMarketplaceContentPurgeCrons());
}

// ---------------------------------------------------------------------------
// Scheduler control API (Phase F — Admin Safety Controls)
// ---------------------------------------------------------------------------

let lastCycleAt: Date | null = null;
let lastCycleProcessed = 0;

/** Pause the scheduler by setting a system setting flag. */
export async function pauseScheduler(adminId?: string): Promise<void> {
  const { setSetting } = require('./settingsService');
  await setSetting('scheduler_paused', true, adminId);
  console.log(`[Scheduler] PAUSED by ${adminId || 'system'}`);
}

/** Resume the scheduler by clearing the pause flag. */
export async function resumeScheduler(adminId?: string): Promise<void> {
  const { setSetting } = require('./settingsService');
  await setSetting('scheduler_paused', false, adminId);
  console.log(`[Scheduler] RESUMED by ${adminId || 'system'}`);
}

/** Get the current scheduler status. */
export async function getSchedulerStatus(): Promise<{
  paused: boolean;
  last_cycle_at: string | null;
  pending_actions: number;
  processing_actions: number;
}> {
  const { getSetting: getSettingFn } = require('./settingsService');
  const paused = await getSettingFn('scheduler_paused');

  const pendingCount = await ScheduledEmail.count({
    where: { status: 'pending', scheduled_for: { [Op.lte]: new Date() } },
  });
  const processingCount = await ScheduledEmail.count({
    where: { status: 'processing' },
  });

  return {
    paused: paused === true || paused === 'true',
    last_cycle_at: lastCycleAt?.toISOString() || null,
    pending_actions: pendingCount,
    processing_actions: processingCount,
  };
}

/** Get launch readiness assessment. */
export async function getLaunchReadiness(): Promise<{
  pending_actions: { email: number; sms: number; voice: number };
  active_campaigns: number;
  enrolled_leads: number;
  channels_configured: { email: boolean; sms: boolean; voice: boolean };
  blockers: string[];
  safe_to_launch: boolean;
}> {
  const { getSetting: gs } = require('./settingsService');

  const [emailCount, smsCount, voiceCount] = await Promise.all([
    ScheduledEmail.count({ where: { status: 'pending', channel: 'email' } }),
    ScheduledEmail.count({ where: { status: 'pending', channel: 'sms' } }),
    ScheduledEmail.count({ where: { status: 'pending', channel: 'voice' } }),
  ]);

  const activeCampaigns = await Campaign.count({ where: { status: 'active' } });
  const enrolledLeads = await CampaignLead.count({ where: { status: 'active' } });

  const smtpUser = await gs('smtp_user');
  const synthflowKey = await gs('synthflow_api_key');
  const ghlEnabled = await gs('ghl_enabled');

  const emailConfigured = !!smtpUser;
  const voiceConfigured = !!synthflowKey;
  const smsConfigured = ghlEnabled === true || ghlEnabled === 'true';

  const blockers: string[] = [];
  if (!emailConfigured && emailCount > 0) blockers.push('SMTP not configured but email actions pending');
  if (!voiceConfigured && voiceCount > 0) blockers.push('Synthflow not configured but voice actions pending');
  if (!smsConfigured && smsCount > 0) blockers.push('GHL not enabled but SMS actions pending');

  // Check for test leads enrolled in active campaigns
  const testLeadEnrollments = await sequelize.query(
    `SELECT COUNT(*) as count FROM campaign_leads cl
     JOIN leads l ON cl.lead_id = l.id
     WHERE l.source = 'campaign_test' AND cl.status = 'active'`,
    { type: QueryTypes.SELECT },
  ) as any[];
  const testLeadCount = parseInt(testLeadEnrollments[0]?.count || '0', 10);
  if (testLeadCount > 0) blockers.push(`${testLeadCount} test lead(s) enrolled in active campaigns`);

  return {
    pending_actions: { email: emailCount, sms: smsCount, voice: voiceCount },
    active_campaigns: activeCampaigns,
    enrolled_leads: enrolledLeads,
    channels_configured: { email: emailConfigured, sms: smsConfigured, voice: voiceConfigured },
    blockers,
    safe_to_launch: blockers.length === 0,
  };
}
