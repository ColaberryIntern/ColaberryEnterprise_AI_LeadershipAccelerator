import type { GatewayDeps, authorizeVoiceCall, dispatchAuthorized } from '../../voice/gateway/voiceGateway';
import type { VoiceProvider } from '../../voice/contracts/providers';
import type { pinSession, unpinSession } from '../../voice/rollout/callSessions';
import { usE164 } from '../../voice/phoneMock/phoneMockService';
import { DEMO_SETTINGS, type DemoSettings } from '../packDemoSettings';
import type { SiteKnowledge } from '../packDemoPrompt';
import type { DemoRecord } from '../packDemoStore';
import type { SolutionPackRow } from '../packSchema';
import { callsAvailable, CODE_TTL_MINUTES, MAX_WRONG_CODES, PACK_CALL_PATH, PACK_CALL_PURPOSE, PACK_CALL_TENANT_ID, REF_PREFIX, type PackCallConfig } from './packCallConfig';
import { PACK_CALL_VERSION, packCallProfile } from './packCallProfile';
import type { CallRow, PackCallStore } from './packCallStore';
import type { VerifyResult } from './packCallVerify';

/**
 * "Call me now" on the Solution Pack demo (SP1.10). After the visitor started the try-it demo (their business settings
 * are stored for the session), they type a US mobile number, tick consent, get a texted code (Twilio Verify), type it,
 * and our number calls them; the SAME demo agent (pack prompt, settings, site text) answers as their business.
 *
 * requestCode order (each step can only refuse): switches (404) -> consent literally true and a US number (400) ->
 * demo started for this pack (409 DemoNotStarted) -> number not opted out (403) -> per-session/IP/number code limits
 * under one lock (429) -> Twilio Verify start (503/502; the row is failed and its number cleared).
 *
 * placeCall order: switches (404) -> a 6-digit code (400) -> demo started (409) -> the session's live row (409
 * NotVerified / CallInProgress) -> the code check (400 WrongCode, 429 after MAX_WRONG_CODES, 503) -> the dial claim
 * under one lock: one call a session, per number, per IP, the daily cap (429; a double click is 409 CallInProgress) ->
 * the Voice Gateway (kill switch, path, consent = verified row, opt-outs, its own caps; 403 NotNow / 429) -> the
 * voice_calls row, the pinned profile (memory only), ONE dispatch, no retry; an unknown outcome is never redialed.
 * Modeled on phoneMock/phoneMockService.ts. The number is never logged or returned, and is cleared from the row right
 * after the dial attempt whatever happened (finally). No lead is created and no transcript is stored here.
 */
export type CallResult = { status: number; body: Record<string, unknown> };

export interface PackCallDeps {
  config: () => PackCallConfig;
  store: PackCallStore;
  findDemo: (sessionId: string) => Promise<DemoRecord | null>;
  hash: (e164: string) => string;
  optedOut: (phoneHash: string) => Promise<boolean>;
  verify: { start: (e164: string) => Promise<VerifyResult>; check: (e164: string, code: string) => Promise<VerifyResult> };
  provider: () => VoiceProvider | { error: string };
  gatewayDeps: (c: PackCallConfig) => GatewayDeps;
  authorize: typeof authorizeVoiceCall;
  dispatch: typeof dispatchAuthorized;
  insertCall: (callId: string, rowId: string, refNo: string) => Promise<void>;
  setCallState: (callId: string, state: 'failed' | 'blocked' | 'dispatch_unknown', errorClass: string | null) => Promise<void>;
  pin: typeof pinSession;
  unpin: typeof unpinSession;
  log: (line: Record<string, unknown>) => void;
  now: () => Date;
}

export interface CodeInput { pack: SolutionPackRow; sessionId: string; phone: unknown; consent: unknown; ipHash: string | null; correlationId: string }
export interface CallInput { pack: SolutionPackRow; sessionId: string; code: unknown; ipHash: string | null; correlationId: string }

const NOT_AVAILABLE: CallResult = { status: 404, body: { error: 'NotAvailable' } };
const NOT_STARTED: CallResult = { status: 409, body: { error: 'DemoNotStarted' } };
const errName = (e: unknown, fallback: string): string => (e as { name?: string })?.name || fallback;

type Demo = { settings: DemoSettings; site: SiteKnowledge };
async function demoFor(pack: SolutionPackRow, sessionId: string, d: PackCallDeps): Promise<Demo | null> {
  const demo = await d.findDemo(sessionId);
  const settings = demo && demo.pack_slug === pack.slug ? DEMO_SETTINGS.safeParse(demo.settings) : null;
  return demo && settings?.success ? { settings: settings.data, site: { text: demo.site_text, status: demo.site_status } } : null;
}

export async function requestCode(input: CodeInput, d: PackCallDeps): Promise<CallResult> {
  const c = d.config();
  if (!callsAvailable(c)) return NOT_AVAILABLE;
  if (input.consent !== true) return { status: 400, body: { error: 'ConsentRequired' } };
  const e164 = usE164(input.phone);
  if (!e164) return { status: 400, body: { error: 'ValidationError', reason: 'a US mobile number is needed' } };
  if (!(await demoFor(input.pack, input.sessionId, d))) return NOT_STARTED;
  const phoneHash = d.hash(e164);
  const base = { correlation_id: input.correlationId, session_id: input.sessionId, pack: input.pack.slug };
  if (await d.optedOut(phoneHash)) {
    d.log({ level: 'warn', event: 'solution_pack_call_code_refused', outcome: 'skipped', error_class: 'Suppressed', ...base });
    return { status: 403, body: { error: 'NotNow', reason: 'suppressed' } };
  }
  const admitted = await d.store.admitCode({ sessionId: input.sessionId, packSlug: input.pack.slug, phone: e164, phoneHash, ipHash: input.ipHash });
  if (!admitted.ok) {
    d.log({ level: 'warn', event: 'solution_pack_call_code_refused', outcome: 'skipped', error_class: 'RateLimitError', reason: admitted.reason, ...base });
    return { status: 429, body: { error: admitted.reason } };
  }
  const t0 = Date.now();
  const sent = await d.verify.start(e164);
  if (!sent.ok) {
    await d.store.markEnded(admitted.id, 'failed', sent.errorClass);
    d.log({ level: 'error', event: 'solution_pack_call_code_failed', outcome: 'failure', error_class: sent.errorClass, duration_ms: Date.now() - t0, row: admitted.id, ...base });
    return { status: sent.errorClass === 'VerifyRejected' ? 502 : 503, body: { error: sent.errorClass } };
  }
  d.log({ level: 'info', event: 'solution_pack_call_code_sent', outcome: 'success', duration_ms: Date.now() - t0, row: admitted.id, ...base });
  return { status: 202, body: { status: 'code_sent', expires_in_minutes: CODE_TTL_MINUTES } };
}

/** The code check for a row still waiting on its code; null when it passed. */
async function checkCode(row: CallRow, code: string, base: Record<string, unknown>, d: PackCallDeps): Promise<CallResult | null> {
  if (!row.phone) return { status: 409, body: { error: 'NotVerified' } };
  const v = await d.verify.check(row.phone, code);
  if (v.ok) { await d.store.markVerified(row.id); return null; }
  if (v.errorClass === 'VerifyRejected') {
    const w = await d.store.wrongCode(row.id, MAX_WRONG_CODES);
    d.log({ level: 'warn', event: 'solution_pack_call_wrong_code', outcome: 'skipped', error_class: w.refused ? 'TooManyAttempts' : 'VerifyRejected', attempts: w.attempts, row: row.id, ...base });
    return w.refused ? { status: 429, body: { error: 'TooManyAttempts' } } : { status: 400, body: { error: 'WrongCode', attempts_left: Math.max(0, MAX_WRONG_CODES - w.attempts) } };
  }
  d.log({ level: 'error', event: 'solution_pack_call_check_failed', outcome: 'failure', error_class: v.errorClass, row: row.id, ...base });
  return { status: 503, body: { error: v.errorClass } };
}

export async function placeCall(input: CallInput, d: PackCallDeps): Promise<CallResult> {
  const c = d.config();
  if (!callsAvailable(c)) return NOT_AVAILABLE;
  const code = typeof input.code === 'string' ? input.code.trim() : '';
  if (!/^\d{6}$/.test(code)) return { status: 400, body: { error: 'ValidationError', reason: 'the 6-digit code is needed' } };
  const demo = await demoFor(input.pack, input.sessionId, d);
  if (!demo) return NOT_STARTED;
  const row = await d.store.current(input.sessionId);
  if (!row) return { status: 409, body: { error: 'NotVerified' } };
  if (row.status === 'dialing') return { status: 409, body: { error: 'CallInProgress' } };
  const base = { correlation_id: input.correlationId, session_id: input.sessionId, pack: input.pack.slug };
  if (row.status === 'code_sent') {
    const refused = await checkCode(row, code, base, d);
    if (refused) return refused;
  }
  const claim = await d.store.claimDial({ id: row.id, sessionId: input.sessionId, ipHash: input.ipHash, dailyCap: c.dailyCap });
  if (!claim.ok) {
    if (claim.reason === 'CallInProgress' || claim.reason === 'NotVerified') return { status: 409, body: { error: claim.reason } };
    await d.store.markEnded(row.id, 'refused', claim.reason);
    d.log({ level: 'warn', event: 'solution_pack_call_refused', outcome: 'skipped', error_class: 'RateLimitError', reason: claim.reason, row: row.id, ...base });
    return { status: 429, body: { error: claim.reason } };
  }
  return dial(row, input.pack, demo, c, base, d);
}

const GATEWAY_LIMITS: Record<string, string> = { destination_cap: 'NumberLimit', tenant_cap: 'DailyLimit' };

async function dial(row: CallRow, pack: SolutionPackRow, demo: Demo, c: PackCallConfig, base: Record<string, unknown>, d: PackCallDeps): Promise<CallResult> {
  let callId: string | null = null;
  let finalStatus: 'failed' | 'refused' | null = 'failed';
  let errorClass: string | null = 'RequestFailed';
  try {
    const provider = d.provider();
    if ('error' in provider) { errorClass = 'ProviderUnavailable'; return { status: 503, body: { error: 'ProviderUnavailable' } }; }
    const deps = d.gatewayDeps(c);
    const auth = await d.authorize({
      contractVersion: 1, tenantId: PACK_CALL_TENANT_ID, brandSlug: 'colaberry', path: PACK_CALL_PATH, callType: 'solution_pack_demo', profileId: PACK_CALL_VERSION,
      recipientRef: `${REF_PREFIX}${row.refNo}`, idempotencyKey: `sp-call:${row.id}`, consentRef: `visitor-verified:${row.id}`, purpose: PACK_CALL_PURPOSE,
      context: { pack_call: row.id, pack: pack.slug }, testMode: false,
    }, deps);
    if (auth.outcome !== 'authorized') {
      finalStatus = 'refused'; errorClass = auth.reason;
      d.log({ level: 'warn', event: 'solution_pack_call_gateway_refused', outcome: 'skipped', error_class: 'CallRefused', reason: auth.reason, row: row.id, ...base });
      const limit = GATEWAY_LIMITS[auth.reason];
      return limit ? { status: 429, body: { error: limit } } : { status: 403, body: { error: 'NotNow', reason: auth.reason } };
    }
    callId = auth.dispatch.callId;
    await d.insertCall(callId, row.id, row.refNo);
    d.pin(callId, { profile: packCallProfile(pack, demo.settings, demo.site, d.now()), tools: [], agentKey: 'solution-pack-demo', held: [] });
    await d.store.markDialed(row.id, callId);
    const result = await d.dispatch(auth, provider, deps);
    const live = result.outcome === 'accepted' || result.outcome === 'unknown';
    if (live) {
      finalStatus = null; // the call may be live: the row stays 'dialing' until the sweep ends it
      if (result.outcome === 'unknown') await d.setCallState(callId, 'dispatch_unknown', null);
    } else {
      d.unpin(callId);
      errorClass = ('errorClass' in result ? result.errorClass : result.reason) ?? result.outcome;
      await d.setCallState(callId, result.outcome === 'blocked' ? 'blocked' : 'failed', errorClass);
    }
    d.log({ level: result.outcome === 'accepted' ? 'info' : 'warn', event: 'solution_pack_call_dispatched', outcome: result.outcome, call_id: callId, row: row.id, ...base });
    return live ? { status: 202, body: { status: 'calling', outcome: result.outcome } } : { status: 502, body: { error: 'CallFailed' } };
  } catch (e) {
    if (callId) d.unpin(callId);
    errorClass = errName(e, 'UnknownError');
    d.log({ level: 'error', event: 'solution_pack_call_failed', outcome: 'failure', error_class: errorClass, row: row.id, ...base });
    throw e;
  } finally {
    // Never leave the number behind: a closed row is cleared; a dialed row's number is cleared too.
    const cleanup = (x: Error) => d.log({ level: 'error', event: 'solution_pack_call_cleanup_failed', outcome: 'failure', error_class: x.name || 'DatabaseError', row: row.id, ...base });
    if (finalStatus) await d.store.markEnded(row.id, finalStatus, errorClass).catch(cleanup);
    else await d.store.clearPhone(row.id).catch(cleanup);
  }
}
