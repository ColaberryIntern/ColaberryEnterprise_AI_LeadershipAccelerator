import { env } from '../config/env';
import { safeRecordingUrl } from './voice/synthflowWebhookAuth';
import { normalizePhone } from '../utils/phone';
import { getTestOverrides } from './settingsService';
import { isKillSwitchActive } from './launchSafety';
import { redactForLogs } from '../utils/piiRedaction';
import { classifyError } from '../utils/errorClassifier';
import { isVoicePathAllowed, voiceCallPathKey } from './voice/voiceCallPaths';
import { loadVoiceConfig } from './voice/voiceConfig';
import { isSynthflowRetired, logSynthflowRetiredSkip, SYNTHFLOW_RETIRED_REASON } from './voice/synthflowRetirement';

// Lazy import (matches alertDeliveryService.ts's convention): avoids pulling
// the full Sequelize/model graph into every synthflowService import.
async function emitFailureEvent(params: Parameters<typeof import('./aiEventService').emitAiEvent>[0]): Promise<void> {
  try {
    const { emitAiEvent } = await import('./aiEventService');
    await emitAiEvent(params);
  } catch (err: any) {
    console.error(JSON.stringify({
      level: 'error', service: 'backend', event: 'emit_failure_event_failed',
      outcome: 'failure', error_class: err?.constructor?.name ?? 'Error',
      context: { event_type: params.event_type, message: err?.message },
    }));
  }
}

/**
 * VS1.6 rollout switch: route legacy dials through the Voice Gateway. Read per call from the VALIDATED
 * voice config (VS1.7), so an invalid voice config means off here exactly as the boot log and preflight say.
 */
function legacyGatewayOn(): boolean {
  return loadVoiceConfig().VOICE_GATEWAY_LEGACY_ENABLED;
}

/**
 * 'open_house' (OH1m) is the Open House countdown call on our own agent
 * (SYNTHFLOW_OPEN_HOUSE_AGENT_ID). It has NO fallback: unset means the call is refused.
 */
export type VoiceCallType = 'welcome' | 'interest' | 'callback' | 'internship_interview' | 'project_discovery' | 'open_house';

interface VoiceCallParams {
  name: string;
  phone: string;
  callType: VoiceCallType;
  /**
   * Which brand is calling. Absent means the Colaberry bootcamp agents, which is what
   * every existing caller means and why this is optional rather than required.
   */
  brandSlug?: string;
  /** Dynamic prompt/instructions for the AI agent on this specific call */
  prompt?: string;
  /** Structured context passed as customer variables to the AI agent */
  context?: {
    lead_name: string;
    lead_company?: string;
    lead_title?: string;
    lead_email?: string;
    lead_score?: number;
    lead_interest?: string;
    cohort_name?: string;
    cohort_start_date?: string;
    cohort_seats_remaining?: number;
    conversation_history?: string;
    step_goal?: string;
  };
  /** VS4.6: the lead and the logical-call key. Required on a VOICE_ROLLOUT_PATHS path (else skipped); ignored elsewhere. */
  rollout?: { leadId: number; idempotencyKey: string };
}

interface SynthflowResponse {
  success: boolean;
  data?: any;
  error?: string;
  /** OH1m: on a refused dial, Synthflow's HTTP status and its raw response body. */
  status?: number;
  rawBody?: string;
}

/**
 * Read a response body as text first, then try JSON. Synthflow's error pages are not always
 * JSON, and `response.json()` on an HTML error threw away the only evidence of why a dial
 * was refused. Falls back to json() for fetch-likes that have no text().
 */
async function readBody(response: any): Promise<{ raw: string; data: any }> {
  if (typeof response?.text === 'function') {
    const raw = String(await response.text());
    try {
      return { raw, data: raw.trim() ? JSON.parse(raw) : {} };
    } catch {
      return { raw, data: null };
    }
  }
  const data = await response.json();
  return { raw: JSON.stringify(data ?? null), data };
}

/**
 * Which Synthflow agent should speak on this call.
 *
 * The agent carries its own knowledge base server-side, so this choice decides what the
 * person on the phone is told about — and by whom.
 *
 * ## The other brands never fall back
 *
 * Every Colaberry route here degrades to a neighbouring agent when its slot is unset, which
 * is reasonable while those agents all speak for the same business. AI Flotation and
 * OpportunityLift do not: their caller answering the phone to a Colaberry bootcamp agent is
 * worse than no call at all, and it is the exact outcome giving them their own agents was
 * meant to prevent.
 *
 * OpportunityLift is the sharper case. A scholarship applicant reaching the generic callback
 * agent would be answered by the bootcamp's saved training-site script - a person asking a
 * charity for help, spoken to as a sales lead. So an unconfigured slot returns empty and the
 * caller skips deterministically rather than dialling with somebody else's voice.
 */
export function resolveAgentId(params: { callType: VoiceCallType; brandSlug?: string }): string {
  /*
   * OH1m: the Open House countdown call, on our own agent. FIRST and with NO FALLBACK:
   * a registrant expecting a friendly "see you at the Open House" must never reach an
   * agent carrying a sales or callback script. Unset returns '' and triggerVoiceCall
   * refuses the call with an error naming the missing variable.
   */
  if (params.callType === 'open_house') return env.synthflowOpenHouseAgentId || '';
  /*
   * Project discovery. FIRST, for the same reason the internship slot is first:
   * a student expecting to be asked about the system they are building must never
   * reach an agent carrying a sales script. This is an architecture interview, and
   * a saved lead-capture prompt would drift from application truth the moment
   * either changed.
   *
   * NO FALLBACK, deliberately - not even to the AI Flotation shell. That shell is
   * safe to borrow because its saved prompt is literally `{prompt}`, but borrowing
   * it here would put a student's project call on AI Flotation's caller ID, and a
   * student who did not ask to hear from a delivery company would be right to
   * treat that as a cold call. Unset returns '' and the caller offers chat.
   */
  if (params.callType === 'project_discovery') return env.synthflowProjectDiscoveryAgentId;
  // AI Internship interview. FIRST, so an applicant expecting a qualification
  // interview can never reach an agent carrying a bootcamp sales script.
  //
  // WHEN ITS OWN SLOT IS UNSET IT BORROWS THE AI FLOTATION SHELL, which is the
  // decision Ali took on 2026-09-09 ("use the agent we already have, we will carry
  // that into production for now") — and it is safe for exactly the reason the
  // OpportunityLift branch below already relies on: the AI Flotation agent's saved
  // prompt is literally `{prompt}`, so it has no opinions of its own and whatever
  // we send at call time IS the call. Borrowing a shell is not borrowing a voice.
  //
  // What it must NEVER fall through to is `synthflowCallbackAgentId` or
  // `synthflowInterestAgentId`: those carry saved bootcamp/training-site scripts,
  // so an internship applicant would be sold a bootcamp seat by an agent that
  // never heard of the internship. That is the defect this whole function's
  // comments exist to prevent, and it stays prevented.
  //
  // If BOTH slots are empty the call is skipped with `no_agent_id` rather than
  // dialling an unscripted agent.
  if (params.callType === 'internship_interview' || params.brandSlug === 'colaberry-internship') {
    return env.synthflowInternshipAgentId || env.synthflowAiFlotationAgentId;
  }
  if (params.brandSlug === 'ai-flotation') return env.synthflowAiFlotationAgentId;
  // W28: the Enterprise intake. Ali, 2026-11-22: "let's use that agent" - with no agent of its
  // own configured it BORROWS the prompt-only shell (AI Flotation / "Edu: Cory - Outbound"), the
  // same precedent as internship and CPN. The call prompt names the caller, so a shared caller ID
  // is honest. Its own SYNTHFLOW_ENTERPRISE_INTAKE_AGENT_ID still wins when set.
  if (params.brandSlug === 'enterprise-intake') return env.synthflowEnterpriseIntakeAgentId || env.synthflowAiFlotationAgentId;
  // Agent comms tool: the shared place_ai_call tool any granted agent uses. Same shell agent
  // unless it is given its own; the per-call prompt carries the agent's persona and purpose.
  if (params.brandSlug === 'agent-tool') return env.synthflowAgentToolAgentId || env.synthflowAiFlotationAgentId;

  // OpportunityLift. Its own slot when configured, otherwise it BORROWS THE AI
  // FLOTATION SHELL - and the distinction between those two fallbacks is the whole
  // point of this branch.
  //
  // The Colaberry agents below carry their own saved scripts. Falling through to one
  // of those would answer a scholarship applicant as the bootcamp's callback line: a
  // person asking a charity for help, spoken to as a sales lead. That was the defect,
  // and it stays fixed - CPN never reaches them.
  //
  // The AI Flotation agent is different in kind. Its saved prompt is literally
  // `{prompt}`, so it has no opinions of its own and whatever we send at call time
  // IS the call. Borrowing a shell is not borrowing a voice. That is the architecture
  // voiceCallPrompt.ts describes: "one agent and one phone number can serve several
  // brands, the instructions can change without touching a vendor dashboard."
  //
  // Ali, 2026-09-08, asked for this explicitly while phone-number provisioning is
  // blocked, and it is safe precisely because the shell holds no script. The cost is
  // real and not hidden: the CALLER ID is AI Flotation's number, so the prompt opens
  // by saying who it is calling for and /scholarships/ warns that the number may not
  // look like ours. Set SYNTHFLOW_CPN_AGENT_ID to take that cost away.
  if (params.brandSlug === 'cpn') {
    return env.synthflowCpnAgentId || env.synthflowAiFlotationAgentId;
  }

  // 'callback' (inbound "call me now") uses its own dedicated agent so it never
  // conflates with Maya's proactive interest calls. Falls back to the interest
  // agent when the callback slot is unset so the feature works with minimal config.
  if (params.callType === 'welcome') return env.synthflowWelcomeAgentId;
  if (params.callType === 'callback') return env.synthflowCallbackAgentId || env.synthflowInterestAgentId;
  return env.synthflowInterestAgentId;
}

export async function triggerVoiceCall(params: VoiceCallParams): Promise<SynthflowResponse> {
  // SECURITY (TBI audit P0-2): the global kill switch must actually stop outbound voice calls,
  // not merely flip a DB flag. Check it first so an emergency stop is effective.
  if (await isKillSwitchActive()) {
    console.warn('[Synthflow] BLOCKED by kill switch — not initiating voice call.');
    return { success: true, data: { skipped: true, reason: 'kill_switch_active' } };
  }

  if (!env.enableVoiceCalls) {
    console.log('[Synthflow] Voice calls disabled via ENABLE_VOICE_CALLS. Skipping.');
    return { success: true, data: { skipped: true, reason: 'feature_disabled' } };
  }

  // Agent comms tool (Ali, 2026-11-22): only the call paths named in VOICE_CALL_PATHS may dial.
  // Fail closed: an unset list dials no one, so ENABLE_VOICE_CALLS alone cannot wake every path.
  const pathKey = voiceCallPathKey(params);
  if (!isVoicePathAllowed(pathKey)) {
    console.warn(JSON.stringify({ level: 'warn', service: 'synthflow', event: 'voice_path_not_allowed', outcome: 'skipped',
      context: { path: pathKey || '(none)', call_type: params.callType } }));
    return { success: true, data: { skipped: true, reason: 'path_not_allowed' } };
  }

  if (!params.phone) {
    console.log('[Synthflow] No phone number provided. Skipping voice call.');
    return { success: true, data: { skipped: true, reason: 'no_phone' } };
  }

  if (!env.synthflowApiKey) {
    console.warn('[Synthflow] API key not configured. Skipping voice call.');
    return { success: true, data: { skipped: true, reason: 'no_api_key' } };
  }

  const agentId = resolveAgentId({ callType: params.callType, brandSlug: params.brandSlug });

  if (!agentId && params.callType === 'open_house') {
    // Refused, not skipped: the countdown step records the error instead of claiming a call.
    const error = 'SYNTHFLOW_OPEN_HOUSE_AGENT_ID is not set: refusing to place an Open House call on any other agent';
    console.warn(`[Synthflow] ${error}`);
    return { success: false, error, data: { skipped: true, reason: 'no_open_house_agent_id' } };
  }

  if (!agentId) {
    console.warn(`[Synthflow] No agent ID configured for ${params.callType}. Skipping.`);
    return { success: true, data: { skipped: true, reason: 'no_agent_id' } };
  }

  // The shell agent's saved prompt is only `{prompt}`. The instructions therefore arrive
  // at call time, and without them the agent is not neutral - it is unscripted, on a
  // number the person may associate with a different business. Refusing to dial is the
  // safe outcome; a silent no-op is better than an improvised call.
  //
  // THIS USED TO NAME ONE BRAND, AND THE RATIONALE ABOVE NAMES NONE.
  //
  // The check read `brandSlug === 'ai-flotation'`, which was every brand wired to voice
  // at the time it was written. Any other brand arriving here without a prompt would
  // have dialled a stranger with an empty instruction block - precisely the outcome the
  // paragraph above calls unacceptable, forbidden for one brand and permitted for
  // everyone else. Nothing had routed a second brand to voice yet, so it had never
  // fired: it was a trap armed for whoever came next, which was CPN.
  //
  // Now any branded call must carry its own instructions, and a brand without them is
  // skipped with a reason - a visible no-op rather than an improvised call.
  if (params.brandSlug && !(params.prompt || '').trim()) {
    console.warn(
      `[Synthflow] ${params.brandSlug} call has no prompt. Refusing to dial an unscripted agent.`
    );
    return { success: true, data: { skipped: true, reason: 'no_prompt' } };
  }

  // Check global test mode — redirect phone if enabled
  let actualPhone = params.phone;
  try {
    const test = await getTestOverrides();
    if (test.enabled && test.phone) {
      console.log(`[Synthflow] TEST MODE: redirecting call from ${redactForLogs(params.phone)} to ${redactForLogs(test.phone)}`);
      actualPhone = test.phone;
    }
  } catch {
    // If settings DB fails, don't block the call
  }

  // Normalize to E.164 before it leaves for Synthflow. Synthflow forwards the
  // number to Twilio as-is, only prepending a bare '+' if there is none — so a
  // 10-digit US number typed on the form ('2025550123') went out as
  // '+2025550123', which Twilio reads as a foreign country code (+20, Egypt, here) and
  // rejects with 32205 "No International Permission". A US internship applicant's
  // interview call therefore never connected. normalizePhone turns that into
  // '+12025550123'; an already-'+'-prefixed number is left as it is.
  const dialPhone = normalizePhone(actualPhone);
  if (!dialPhone) {
    // Fewer than 7 digits, or otherwise unusable. Dialing it would burn a call on
    // a guaranteed telephony error, so skip with a reason the caller can surface.
    console.warn(`[Synthflow] Phone ${redactForLogs(actualPhone)} is not a dialable number. Skipping.`);
    return { success: true, data: { skipped: true, reason: 'invalid_phone' } };
  }
  actualPhone = dialPhone;

  // OH1: the last brake on EVERY outbound call, whichever path it came from: call hours
  // (10 AM - 8 PM Central), at most 2 dials per number per 24h, fail closed. Staff alert
  // numbers are exempt. See voice/voiceDialGuard.ts for why this lives here.
  // Unit tests exercise triggerVoiceCall without a database; the guard has its own tests.
  // With VOICE_GATEWAY_LEGACY_ENABLED on (VS1.6), the gateway's atomic reservation replaces this
  // count-then-record guard below; with it off (the default) nothing here changes.
  if (!legacyGatewayOn() && (process.env.NODE_ENV !== 'test' || process.env.VOICE_DIAL_GUARD_IN_TESTS === '1')) {
    const { checkDialGuard } = await import('./voice/voiceDialGuard');
    const guard = await checkDialGuard(actualPhone);
    if (!guard.ok) {
      console.warn(`[Synthflow] Dial guard refused ${redactForLogs(actualPhone)}: ${guard.reason}`);
      return { success: true, data: { skipped: true, reason: guard.reason } };
    }
  }

  // Build custom_variables array per Synthflow V2 API docs
  const customVariables: { key: string; value: string }[] = [];

  if (params.context) {
    const ctx = params.context;
    if (ctx.lead_company) customVariables.push({ key: 'company', value: ctx.lead_company });
    if (ctx.lead_title) customVariables.push({ key: 'title', value: ctx.lead_title });
    if (ctx.lead_email) customVariables.push({ key: 'email', value: ctx.lead_email });
    if (ctx.lead_score) customVariables.push({ key: 'lead_score', value: String(ctx.lead_score) });
    if (ctx.lead_interest) customVariables.push({ key: 'interest_area', value: ctx.lead_interest });
    if (ctx.cohort_name) customVariables.push({ key: 'next_cohort', value: ctx.cohort_name });
    if (ctx.cohort_start_date) customVariables.push({ key: 'cohort_start_date', value: ctx.cohort_start_date });
    if (ctx.cohort_seats_remaining != null) customVariables.push({ key: 'seats_remaining', value: String(ctx.cohort_seats_remaining) });
    if (ctx.conversation_history) customVariables.push({ key: 'conversation_history', value: ctx.conversation_history });
    if (ctx.step_goal) customVariables.push({ key: 'call_objective', value: ctx.step_goal });
  }

  // Build the request body per Synthflow V2 API docs
  const requestBody: Record<string, any> = {
    model_id: agentId,
    phone: actualPhone,
    name: params.name,
  };

  // Tell Synthflow where to post completion, per call. Relying on the agent's dashboard
  // setting left every AI Flotation call at `sent` forever - three out of three, no
  // transcript, no completion, nothing extracted - because nobody had set it there.
  if (env.synthflowWebhookUrl) {
    requestBody.external_webhook_url = env.synthflowWebhookToken && !/[?&]token=/.test(env.synthflowWebhookUrl)
      ? `${env.synthflowWebhookUrl}${env.synthflowWebhookUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(env.synthflowWebhookToken)}`
      : env.synthflowWebhookUrl;
  }

  if (params.prompt) {
    // Sent BOTH ways on purpose. The agent's saved prompt embeds `{prompt}`, which
    // Synthflow fills from custom_variables - so the variable is what actually reaches the
    // conversation. The top-level field is kept because existing callers already rely on
    // it and removing it would change their behaviour silently.
    requestBody.prompt = params.prompt;
    customVariables.push({ key: 'prompt', value: params.prompt });
  }

  if (customVariables.length > 0) {
    requestBody.custom_variables = customVariables;
  }

  // VS4.6: a VOICE_ROLLOUT_PATHS path never reaches Synthflow below; it gets a finished result here (rollout/rolloutDial.ts).
  const { governedCallResult } = await import('./voice/rollout/rolloutDial');
  const governed = await governedCallResult({ pathKey, callType: params.callType, dialPhone: actualPhone, rollout: params.rollout, prompt: params.prompt, customVariables }, () => loadVoiceConfig());
  if (governed) return governed;

  // Synthflow plan cancelled 2026-12-19: nothing below this line may reach Synthflow, through
  // the legacy gateway or the raw fetch. Rollout paths already returned above (direct engines).
  if (isSynthflowRetired()) {
    logSynthflowRetiredSkip('trigger_voice_call', { path: pathKey || '(none)', call_type: params.callType });
    return { success: true, data: { skipped: true, reason: SYNTHFLOW_RETIRED_REASON } };
  }

  // VS1.6: behind VOICE_GATEWAY_LEGACY_ENABLED, the dial goes through the Voice Gateway (policy +
  // atomic reservation + the legacy Synthflow provider) and comes back in this function's exact
  // result shape. Every check above has already run unchanged. Off by default.
  if (legacyGatewayOn()) {
    const { dispatchLegacyViaGateway } = await import('./voice/gateway/legacyFacade');
    const r = await dispatchLegacyViaGateway({
      pathKey, callType: params.callType, brandSlug: params.brandSlug, phoneE164: actualPhone, apiKey: env.synthflowApiKey, requestBody,
    });
    if (r.failure) {
      console.error('[Synthflow] gateway dispatch failed:', r.failure.status ?? '', redactForLogs(r.failure.message).slice(0, 500));
      emitFailureEvent({
        event_type: 'synthflow_call_failed', outcome: 'failure', external_system: 'synthflow',
        error_class: classifyError({ status: r.failure.status, message: r.failure.message }),
        metadata: { message: redactForLogs(r.failure.message).slice(0, 200), via: 'voice_gateway' },
      });
    } else if (r.success && !(r.data && r.data.skipped)) {
      console.log(`[Synthflow] ${params.callType} call initiated via gateway for ${redactForLogs(params.name)}. call_id: ${r.data?.call_id}`);
    }
    const { failure: _failure, ...legacyShape } = r;
    return legacyShape;
  }

  try {
    const response = await fetch('https://api.synthflow.ai/v2/calls', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${env.synthflowApiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });

    // OH1m: text first, then JSON, so a non-JSON error body is kept rather than thrown away.
    const { raw, data } = await readBody(response);

    if (!response.ok) {
      console.error('[Synthflow] API error:', response.status, redactForLogs(raw).slice(0, 500));
      emitFailureEvent({
        event_type: 'synthflow_call_failed',
        outcome: 'failure',
        external_system: 'synthflow',
        error_class: classifyError({ status: response.status, message: raw }),
        metadata: { message: redactForLogs(raw).slice(0, 200) },
      });
      return {
        success: false,
        error: `Synthflow HTTP ${response.status}: ${raw.slice(0, 500)}`,
        status: response.status,
        rawBody: raw.slice(0, 2000),
      };
    }

    // Extract call_id from Synthflow response (varies by API version)
    const d = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    const callId = d.call_id || d.id || d._id || d.data?.call_id || d.data?.id || null;
    if (!callId) {
      console.warn('[Synthflow] call_id is null after extraction. Full response:', redactForLogs(JSON.stringify(d)));
    }
    console.log(`[Synthflow] ${params.callType} call initiated for ${redactForLogs(params.name)}. call_id: ${callId}. Response keys: ${Object.keys(d).join(',')}`);
    if (process.env.NODE_ENV !== 'test' || process.env.VOICE_DIAL_GUARD_IN_TESTS === '1') {
      const { recordDial } = await import('./voice/voiceDialGuard');
      await recordDial(actualPhone, params.callType, callId ? String(callId) : null);
    }
    return { success: true, data: { ...d, call_id: callId } };
  } catch (error: any) {
    console.error('[Synthflow] Request failed:', error.message);
    emitFailureEvent({
      event_type: 'synthflow_call_failed',
      outcome: 'failure',
      external_system: 'synthflow',
      error_class: classifyError(error),
      metadata: { message: String(error?.message || '').slice(0, 200) },
    });
    return { success: false, error: error.message };
  }
}

/**
 * One completed call's outcome, read back from Synthflow's own record.
 *
 * WHY THIS EXISTS. Completion normally arrives on the call-complete webhook, which
 * Synthflow posts from a URL configured per agent in its dashboard. When that is
 * not configured for an agent — as it was not for the internship interviewer — the
 * call still happens and the transcript still exists at Synthflow, but our webhook
 * never fires and the interview is stuck 'in_progress' with nothing extracted.
 * Reading the call back over the API lets us reconcile that without depending on a
 * delivery we do not control.
 */
export interface SynthflowCallRecord {
  status: string;              // 'completed' | 'no-answer' | 'failed' | 'in-progress' | …
  transcript: string;
  disposition: string | null;
  durationSeconds: number | null;
  recordingUrl: string | null;
  endedReason: string | null;
}

/** Terminal states — a call in one of these will not change again. */
export function isTerminalCallStatus(status?: string | null): boolean {
  const s = (status || '').toLowerCase();
  return s === 'completed' || s === 'failed' || s === 'no-answer' || s === 'busy' || s === 'canceled' || s === 'cancelled';
}

/**
 * Fetch one call from Synthflow. Returns null when voice is off, the key is
 * missing, the id is unknown, or the request fails — every one of which the caller
 * must treat as "cannot reconcile right now", never as "the call did not happen".
 */
export async function fetchSynthflowCall(callId: string): Promise<SynthflowCallRecord | null> {
  if (!callId || !env.synthflowApiKey) return null;
  // Retired: same "cannot reconcile right now" answer as a missing key; the caller keeps the row.
  if (isSynthflowRetired()) {
    logSynthflowRetiredSkip('fetch_call');
    return null;
  }
  try {
    const response = await fetch(`https://api.synthflow.ai/v2/calls/${encodeURIComponent(callId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.synthflowApiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as any;
    const call = data?.response?.calls?.[0];
    if (!call) return null;
    const rawDuration = call.duration ?? call.telephony_duration ?? null;
    return {
      status: String(call.status ?? ''),
      transcript: String(call.transcript ?? ''),
      disposition: call.disposition ?? call.end_call_reason ?? null,
      durationSeconds: typeof rawDuration === 'number' ? Math.round(rawDuration) : null,
      recordingUrl: safeRecordingUrl(call.recording_url) || null,
      endedReason: call.end_call_reason ?? null,
    };
  } catch {
    return null;
  }
}
