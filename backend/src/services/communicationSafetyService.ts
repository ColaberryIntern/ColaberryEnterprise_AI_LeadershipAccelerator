/**
 * Communication Safety Service
 *
 * Centralized chokepoint for ALL outbound communication.
 * Enforces: test mode (fail-closed), unsubscribe checks, rate limiting, campaign status.
 *
 * Accepts a generic SendRequest — not coupled to ScheduledEmail model.
 */
import { Op } from 'sequelize';
import { Lead, Campaign, CommunicationLog, UnsubscribeEvent } from '../models';
import { getTestOverrides, getSetting } from './settingsService';
import { assertConsentForSend } from './consentService';
import { checkBrandPreference } from '../modules/communications/brandPreferenceGate';
import { isSuppressedForChannel, type SuppressibleChannel } from './channelSuppression';
// Phase 6 T602: the one global kill switch, its lenient reader (a read error is "off": the decision is unchanged).
// AF12.5: and the scheduler pause, read the opposite way - an unreadable flag blocks the send.
import { isKillSwitchActive, readSchedulerPause } from './launchSafety';
// Phase 5 T511: the journey's campaign registry - a module with no imports, an in-memory lookup.
import { isRegisteredJourneyCampaignKey } from './growthJourney/execution/campaignKeys';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SendChannel = 'email' | 'sms' | 'voice';
// 'agent' added for sends an AI agent initiates in a live conversation, so the audit line
// does not have to call Maya's document send 'manual'. The field is logged and never
// branched on, so adding a member changes no decision.
export type SendSource = 'scheduler' | 'simulator' | 'webhook_reply' | 'manual' | 'agent';

export interface SendRequest {
  leadId: number;
  campaignId?: string | null;
  channel: SendChannel;
  toEmail?: string;
  toPhone?: string;
  simulationId?: string | null;
  source?: SendSource;
}

export interface SendDecision {
  allowed: boolean;
  redirect: { email?: string; phone?: string } | null;
  testMode: boolean;
  blockedReason?: string;
  deliveryMode: 'live' | 'test_redirect' | 'blocked';
}

interface TestOverridesResult {
  enabled: boolean;
  email: string;
  phone: string;
  dbError: boolean;
}

// ---------------------------------------------------------------------------
// Test override cache (30-second TTL)
// ---------------------------------------------------------------------------

let cachedOverrides: TestOverridesResult | null = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 30_000;

/**
 * Fail-closed wrapper around getTestOverrides().
 * If the settings DB is unreachable, assumes test mode is ON and blocks sends
 * rather than allowing real communications through.
 */
export async function getTestOverridesSafe(): Promise<TestOverridesResult> {
  const now = Date.now();
  if (cachedOverrides && now - cacheTimestamp < CACHE_TTL_MS) {
    return cachedOverrides;
  }

  try {
    const overrides = await getTestOverrides();
    cachedOverrides = { ...overrides, dbError: false };
    cacheTimestamp = now;
    return cachedOverrides;
  } catch (err: any) {
    console.error('[CommunicationSafety] Settings DB unavailable — fail CLOSED:', err.message);
    // Fail closed: assume test mode is on, block sends (no test addresses available)
    const fallback: TestOverridesResult = { enabled: true, email: '', phone: '', dbError: true };
    cachedOverrides = fallback;
    cacheTimestamp = now;
    return fallback;
  }
}

/** Clear the test override cache (for testing or after settings change). */
export function clearTestOverrideCache(): void {
  cachedOverrides = null;
  cacheTimestamp = 0;
}

// ---------------------------------------------------------------------------
// Safety checks
// ---------------------------------------------------------------------------

/**
 * Check if a lead is allowed to receive communications.
 * Returns sendable=false if lead is unsubscribed, DND, or bounced.
 *
 * `channel` is OPTIONAL, and omitting it preserves the previous behaviour
 * EXACTLY: any unsubscribe event blocks. Every caller that predates this
 * parameter is in that position, so no unreviewed send path changes.
 *
 * Naming a channel opts into per-channel suppression (§35 D-4): a NEW sms
 * opt-out stops blocking email, while an opt-out recorded before the cutoff
 * still blocks everything, because that is what it meant when it was written
 * and how it has been enforced since. See `channelSuppression.ts` — that
 * asymmetry is the safety property, not an inconsistency.
 */
export async function checkLeadSendable(
  leadId: number,
  channel?: SuppressibleChannel,
): Promise<{ sendable: boolean; reason?: string }> {
  try {
    const lead = await Lead.findByPk(leadId, {
      attributes: ['id', 'status', 'source'],
    });

    if (!lead) {
      return { sendable: false, reason: 'lead_not_found' };
    }

    const blockedStatuses = ['unsubscribed', 'dnd', 'bounced'];
    if (blockedStatuses.includes(lead.status)) {
      return { sendable: false, reason: `lead_${lead.status}` };
    }

    // Unsubscribe events (belt-and-suspenders with lead.status).
    //
    // ALL of them, not just the newest. The previous version read only the most
    // recent row, which was harmless while any row blocked everything — but
    // once channel matters, "the latest one was sms" must not be allowed to
    // hide an older global opt-out sitting behind it.
    // `withdrawn_at` is SELECTED DELIBERATELY. `isSuppressedForChannel` drops withdrawn rows, but
    // it can only drop what it was given: an explicit `attributes` list that omits the column
    // hands it rows whose `withdrawn_at` is `undefined`, which reads as "this unsubscribe stands".
    // The filter would then be silently inert on the single most-used send gate in the codebase.
    const unsubEvents = await UnsubscribeEvent.findAll({
      where: { lead_id: leadId },
      attributes: ['channel', 'created_at', 'withdrawn_at'],
      order: [['created_at', 'DESC']],
    });
    const suppression = isSuppressedForChannel(
      unsubEvents as unknown as { channel: string | null; created_at: Date; withdrawn_at: Date | null }[],
      channel,
    );
    if (suppression.suppressed) {
      return { sendable: false, reason: suppression.reason };
    }

    return { sendable: true };
  } catch (err: any) {
    console.error('[CommunicationSafety] Lead sendable check failed:', err.message);
    // Fail closed — if we can't verify, don't send
    return { sendable: false, reason: 'lead_check_failed' };
  }
}

/**
 * Check if a campaign is in a sendable state.
 * Passes through if no campaignId (e.g. webhook auto-replies with no campaign context).
 */
export async function checkCampaignSendable(
  campaignId?: string | null,
): Promise<{ sendable: boolean; reason?: string; campaignKey?: string | null }> {
  if (!campaignId) return { sendable: true };

  try {
    // Phase 5 T511: `settings` rides this read so step 3.7 can see the campaign's key without a second query.
    const campaign = await Campaign.findByPk(campaignId, {
      attributes: ['id', 'status', 'settings'],
    });

    if (!campaign) {
      return { sendable: false, reason: 'campaign_not_found' };
    }

    if (campaign.status !== 'active') {
      return { sendable: false, reason: `campaign_${campaign.status}` };
    }

    const key = (campaign.settings as Record<string, unknown> | null | undefined)?.campaign_key;
    return { sendable: true, campaignKey: typeof key === 'string' ? key : null };
  } catch (err: any) {
    console.error('[CommunicationSafety] Campaign sendable check failed:', err.message);
    return { sendable: false, reason: 'campaign_check_failed' };
  }
}

/**
 * Enforce a system-wide rate limit on outbound sends.
 * Reads max_sends_per_minute from system settings (default: 20).
 */
export async function enforceGlobalRateLimit(): Promise<{
  allowed: boolean;
  retryAfterMs?: number;
}> {
  try {
    const maxPerMinute = (await getSetting('max_sends_per_minute')) || 20;
    const oneMinuteAgo = new Date(Date.now() - 60_000);

    const recentSends = await CommunicationLog.count({
      where: {
        direction: 'outbound',
        status: 'sent',
        created_at: { [Op.gte]: oneMinuteAgo },
      },
    });

    if (recentSends >= maxPerMinute) {
      return { allowed: false, retryAfterMs: 60_000 };
    }

    return { allowed: true };
  } catch (err: any) {
    console.error('[CommunicationSafety] Rate limit check failed:', err.message);
    // Fail open for rate limiting — a DB error shouldn't block all sends
    return { allowed: true };
  }
}

/**
 * Resolve the final recipient addresses, applying test mode redirects.
 * Fail-closed: if test mode is on but no test address for the channel, BLOCK.
 */
export async function resolveRecipient(req: SendRequest): Promise<SendDecision> {
  const test = await getTestOverridesSafe();

  // DB error → fail closed
  if (test.dbError) {
    return {
      allowed: false,
      redirect: null,
      testMode: true,
      blockedReason: 'settings_db_unavailable',
      deliveryMode: 'blocked',
    };
  }

  // Test mode enabled → redirect or block
  if (test.enabled) {
    if (req.channel === 'email' && !test.email) {
      return {
        allowed: false,
        redirect: null,
        testMode: true,
        blockedReason: 'test_mode_no_test_email',
        deliveryMode: 'blocked',
      };
    }

    if ((req.channel === 'voice' || req.channel === 'sms') && !test.phone) {
      return {
        allowed: false,
        redirect: null,
        testMode: true,
        blockedReason: 'test_mode_no_test_phone',
        deliveryMode: 'blocked',
      };
    }

    return {
      allowed: true,
      redirect: { email: test.email || undefined, phone: test.phone || undefined },
      testMode: true,
      deliveryMode: 'test_redirect',
    };
  }

  // Production mode — no redirect
  return {
    allowed: true,
    redirect: null,
    testMode: false,
    deliveryMode: 'live',
  };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Evaluate whether a send request should proceed.
 * Runs the full safety pipeline:
 *   0. Global kill switch (T602), then the scheduler pause
 *   1. Global rate limit
 *   2. Campaign sendable check
 *   3. Lead sendable check (skip for simulations)
 *   4. Test mode / recipient resolution
 */
export async function evaluateSend(req: SendRequest): Promise<SendDecision> {
  // 0. The global kill switch (Growth Journey Phase 6, T602). `activateKillSwitch` pauses ACTIVE campaigns and
  // disables the outbound agents, but a send already scheduled, a campaign activated after, or a manual send
  // reached this chokepoint without asking the switch - only the journey's hold (3.7) did. Now every send asks
  // first. The LENIENT reader on purpose: a switch that cannot be read is "off" here and the decision is what it
  // was before this step (a database blip must not stop ordinary mail); the journey's strict read stays in the hold.
  if (await isKillSwitchActive()) {
    return { allowed: false, redirect: null, testMode: false, blockedReason: 'kill_switch', deliveryMode: 'blocked' };
  }

  // 0.5. The scheduler pause, which FAILS CLOSED (AF12.5): an unreadable flag blocks rather than
  // being swallowed as "not paused". Reader and reasoning live in `launchSafety` beside the kill
  // switch. The rate limit below still fails open, deliberately - a throttle is not a stop.
  const pause = await readSchedulerPause({
    channel: req.channel, source: req.source ?? null, campaign_id: req.campaignId ?? null,
  });
  if (pause.blocked) {
    return { allowed: false, redirect: null, testMode: false, blockedReason: pause.reason, deliveryMode: 'blocked' };
  }

  // 1. Global rate limit
  const rateCheck = await enforceGlobalRateLimit();
  if (!rateCheck.allowed) {
    return {
      allowed: false,
      redirect: null,
      testMode: false,
      blockedReason: 'global_rate_limit_exceeded',
      deliveryMode: 'blocked',
    };
  }

  // 2. Campaign sendable check
  const campaignCheck = await checkCampaignSendable(req.campaignId);
  if (!campaignCheck.sendable) {
    return {
      allowed: false,
      redirect: null,
      testMode: false,
      blockedReason: campaignCheck.reason,
      deliveryMode: 'blocked',
    };
  }

  // 3. Lead sendable check — skip for simulation sends (test leads)
  if (!req.simulationId) {
    const leadCheck = await checkLeadSendable(req.leadId);
    if (!leadCheck.sendable) {
      return {
        allowed: false,
        redirect: null,
        testMode: false,
        blockedReason: leadCheck.reason,
        deliveryMode: 'blocked',
      };
    }
  }

  // 3.5 Consent gate (TBI P0-3). SHADOW BY DEFAULT — assertConsentForSend records the verdict
  // (ai_events consent.check) but only reports enforced=true when consent_enforcement === 'enforce'.
  // It is swallow-safe and fails OPEN, so a consent-system error can never block a live send.
  // Skip simulations (test leads have no consent records by design).
  if (!req.simulationId) {
    const consent = await assertConsentForSend({
      channel: req.channel,
      leadId: req.leadId,
      email: req.toEmail,
      phone: req.toPhone,
    });
    if (consent.enforced && consent.verdict === 'block') {
      return {
        allowed: false,
        redirect: null,
        testMode: false,
        blockedReason: `consent_${consent.reason}`,
        deliveryMode: 'blocked',
      };
    }
  }

  // 3.6 Per-brand communication permission (master plan §16, DEC-05).
  //
  // Runs AFTER checkLeadSendable on purpose. That check is the authority on global
  // suppression -- hard bounces, complaints, unsubscribes -- which are facts about the
  // ADDRESS and which no brand-level preference may override. This gate only ever
  // narrows what that already allowed.
  //
  // Applies only to campaigns carrying a brand_id, so today's mail is untouched: every
  // existing campaign was backfilled to a brand but none were authored against one, and
  // the gate short-circuits without one. Every future CPN or AI Flotation campaign is
  // enforced from its first send instead of from whenever someone remembers.
  if (!req.simulationId) {
    const brandPref = await checkBrandPreference({
      leadId: req.leadId,
      campaignId: req.campaignId,
      channel: req.channel === 'sms' ? 'sms' : req.channel === 'voice' ? 'voice' : 'email',
    });
    if (!brandPref.allowed) {
      return {
        allowed: false,
        redirect: null,
        testMode: false,
        blockedReason: `brand_${brandPref.reason}`,
        deliveryMode: 'blocked',
      };
    }
  }

  // 3.7 The Growth Journey's send-time hold (Phase 5 T511). For every campaign in production today this
  // is an in-memory registry check and nothing else - no query, no require of the journey tree, no change
  // to the decision. A REGISTERED key reaches the hold: the lead's open receipt, then the same flags, kill
  // switch and pauses the executor asks, so a pause set after enrolment stops step 3, not only step 0.
  if (req.campaignId && isRegisteredJourneyCampaignKey(campaignCheck.campaignKey)) {
    const { checkJourneyHold } = require('./growthJourney/execution/sendHold') as typeof import('./growthJourney/execution/sendHold'); // eslint-disable-line @typescript-eslint/no-var-requires
    const hold = await checkJourneyHold({ leadId: req.leadId, campaignId: req.campaignId, campaignKey: campaignCheck.campaignKey });
    if (hold.held) {
      return { allowed: false, redirect: null, testMode: false, blockedReason: hold.reason, deliveryMode: 'blocked' };
    }
  }

  // 4. Test mode / recipient resolution
  return resolveRecipient(req);
}
