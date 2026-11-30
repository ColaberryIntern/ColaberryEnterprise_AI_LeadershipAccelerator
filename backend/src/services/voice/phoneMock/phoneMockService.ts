/**
 * Career Prep phone mock interview (beta): a pilot student asks to be called; Engine A calls them and
 * asks their own interview questions. The first real (non-test) outbound path on the direct engine.
 *
 * Order (each step can only refuse; nothing dials before the last one):
 *   1. switches: VOICE_STUDIO_ENABLED and VOICE_CAREER_PREP_MOCK_ENABLED, valid config -> 404 when off
 *   2. the number: ONLY the phone on the student's own enrollment record; what they type must match it
 *      (the click, with the box ticked, is their consent, stamped consent_at) -> 400/409
 *   3. per student, under one lock: one mock in flight, at most 2 a day -> 409/429
 *   4. questions from the student's own interview (digits and links stripped), first name for the greeting
 *   5. the gateway: kill switch, path, consent (NO call-hours window: the student asked for this call, exemption
 *      'requested' in voicePolicy.ts), at most 2 per number a day across every path, the DAILY CAP across students,
 *      a stop said on a mock by this student in 30 days, atomic reservation
 *   6. the voice_calls row, the pinned interviewer session (in memory, never stored), ONE dispatch, no
 *      retry; an unknown outcome is reconciled, never redialed
 * The number is never logged or returned, and is cleared from the row right after the dial attempt,
 * whatever happened (finally). A row left waiting by a restart is failed and cleared by sweepPhoneMocks.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { isKillSwitchActiveStrict } from '../../launchSafety';
import { tapVoiceLog } from '../ops/opsMetrics';
import { authorizeVoiceCall, dispatchAuthorized, type GatewayDeps } from '../gateway/voiceGateway';
import { productionDirectProvider } from '../gateway/directEngineProvider';
import { reserveDial, transitionReservation } from '../gateway/voiceReservation';
import { hashDestination } from '../gateway/destinationHash';
import { pinSession, unpinSession } from '../rollout/callSessions';
import type { VoiceProvider } from '../contracts/providers';
import { loadVoiceConfig, type VoiceConfig } from '../voiceConfig';
import { interviewerProfile, INTERVIEWER_VERSION, pickQuestions } from './interviewerProfile';
import * as store from './phoneMockStore';

export const FROM_NUMBER_REF = 'test-line';
export const MAX_SECONDS = 600;
export const PER_STUDENT_PER_DAY = 2;

export type MockResult = { status: number; body: Record<string, unknown> };
const log = (line: Record<string, unknown>) => (line.level === 'warn' || line.level === 'error' ? console.warn : console.log)(JSON.stringify(tapVoiceLog({ service: 'voice-studio', ...line })));

export const mockAvailable = (c: VoiceConfig = loadVoiceConfig()): boolean => c.valid && c.VOICE_STUDIO_ENABLED && c.VOICE_CAREER_PREP_MOCK_ENABLED;

/** A US number in any common format -> +1XXXXXXXXXX, or null. Pure. */
export function usE164(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 30) return null;
  const d = raw.replace(/[\s().-]/g, '').replace(/^\+/, '');
  if (!/^\d+$/.test(d)) return null;
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : null;
}

export function mockGatewayDeps(c: VoiceConfig, enrollmentId: string): GatewayDeps {
  const refNo = (ref: string) => (ref.startsWith('career-prep-mock:') ? ref.slice('career-prep-mock:'.length) : '');
  return {
    mode: 'direct',
    now: () => new Date(),
    killSwitch: isKillSwitchActiveStrict,
    voiceEnabled: () => mockAvailable(c),
    pathAllowed: (p) => p === store.MOCK_PATH,
    resolveDestination: async (ref) => ({ e164: await store.phoneForRef(refNo(ref)), timezone: 'America/Chicago' }),
    // The student pressed "Call me now": a call they asked for, so no call-hours window (Ali, 2026-11-29). Hours only.
    exemptionFor: async () => 'requested',
    consentFor: async (req) => ((await store.consentGiven(refNo(req.recipientRef))) ? 'granted' : 'missing'),
    // This student said stop on a mock, or anyone said stop at this number on any of our direct calls (30 days).
    suppressedFor: async (_req, e164) => (await store.optedOutRecently(enrollmentId)) || store.destinationOptedOut(hashDestination(e164)),
    resolveRoute: async () => ({ routeId: null, profileVersionId: INTERVIEWER_VERSION, engine: 'conversation_relay', fromNumberRef: FROM_NUMBER_REF, maxDurationSeconds: MAX_SECONDS,
      caps: { perDestination24h: PER_STUDENT_PER_DAY, perRoutePerDay: null, perTenantPerDay: c.VOICE_CAREER_PREP_MOCK_DAILY_CAP } }),
    reserve: reserveDial,
    transition: transitionReservation,
    log: (e) => log({ level: 'info', service: 'voice-gateway', ...e }),
  };
}

export interface MockDeps {
  config: () => VoiceConfig;
  store: Pick<typeof store, 'admitRequest' | 'phoneOnFile' | 'markDialing' | 'markEnded' | 'clearPhone'>;
  facts: (enrollmentId: string, interviewId: string | null) => Promise<{ firstName: string | null; interviewId: string | null; questions: unknown[] | null }>;
  provider: () => VoiceProvider | { error: string };
  gatewayDeps: (c: VoiceConfig, enrollmentId: string) => GatewayDeps;
  authorize: typeof authorizeVoiceCall;
  dispatch: typeof dispatchAuthorized;
  insertCall: (callId: string, rowId: string, refNo: string) => Promise<void>;
  setCallState: (callId: string, state: 'failed' | 'blocked' | 'dispatch_unknown', errorClass: string | null) => Promise<void>;
  pin: typeof pinSession;
  unpin: typeof unpinSession;
  log: (line: Record<string, unknown>) => void;
}

export async function requestPhoneMock(enrollmentId: string, body: { phone?: unknown; interviewId?: unknown }, d: MockDeps = productionMockDeps()): Promise<MockResult> {
  const c = d.config();
  if (!mockAvailable(c)) return { status: 404, body: { error: 'NotAvailable' } };
  const typed = usE164(body.phone);
  if (!typed) return { status: 400, body: { error: 'ValidationError', reason: 'a US phone number is needed' } };
  const onFile = usE164(await d.store.phoneOnFile(enrollmentId));
  if (!onFile) return { status: 409, body: { error: 'NoPhoneOnFile' } };
  if (onFile !== typed) return { status: 409, body: { error: 'NotYourNumber' } };
  const interviewId = typeof body.interviewId === 'string' && /^[0-9a-f-]{36}$/i.test(body.interviewId) ? body.interviewId : null;
  const facts = await d.facts(enrollmentId, interviewId);
  const questions = pickQuestions(facts.questions);
  const admitted = await d.store.admitRequest({ enrollmentId, interviewId: facts.interviewId, questions, phone: onFile, perDay: PER_STUDENT_PER_DAY });
  if (!admitted.ok) return { status: admitted.reason === 'DailyLimit' ? 429 : 409, body: { error: admitted.reason, ...(admitted.reason === 'DailyLimit' ? { limit: PER_STUDENT_PER_DAY } : {}) } };

  const row = admitted;
  let callId: string | null = null;
  let finalStatus: 'failed' | 'refused' | null = 'failed';
  let errorClass: string | null = 'RequestFailed';
  try {
    const provider = d.provider();
    if ('error' in provider) { errorClass = 'ProviderUnavailable'; return { status: 503, body: { error: 'ProviderUnavailable' } }; }
    const deps = d.gatewayDeps(c, enrollmentId);
    const auth = await d.authorize({
      contractVersion: 1, tenantId: store.MOCK_TENANT_ID, brandSlug: 'colaberry', path: store.MOCK_PATH, callType: 'practice_interview', profileId: INTERVIEWER_VERSION,
      recipientRef: `career-prep-mock:${row.refNo}`, idempotencyKey: `cp-mock:${row.id}`, consentRef: `student-request:${row.id}`, purpose: store.MOCK_PURPOSE,
      context: { mock: row.id, questions: questions.length }, testMode: false,
    }, deps);
    if (auth.outcome !== 'authorized') {
      finalStatus = 'refused'; errorClass = auth.reason;
      d.log({ level: 'warn', event: 'voice_phone_mock_refused', outcome: 'skipped', error_class: 'MockRefused', reason: auth.reason, mock: row.id });
      return { status: 403, body: { error: 'NotNow', reason: auth.reason } };
    }
    callId = auth.dispatch.callId;
    await d.insertCall(callId, row.id, row.refNo);
    d.pin(callId, { profile: interviewerProfile(questions, facts.firstName), tools: [], agentKey: 'career-prep-interviewer', held: [] });
    await d.store.markDialing(row.id, callId);
    const result = await d.dispatch(auth, provider, deps);
    if (result.outcome === 'accepted' || result.outcome === 'unknown') {
      finalStatus = null; // the call may be live: the row stays 'dialing' until its status callback or the sweep
      if (result.outcome === 'unknown') await d.setCallState(callId, 'dispatch_unknown', null);
    } else {
      d.unpin(callId);
      errorClass = ('errorClass' in result ? result.errorClass : result.reason) ?? result.outcome;
      await d.setCallState(callId, result.outcome === 'blocked' ? 'blocked' : 'failed', errorClass);
    }
    d.log({ level: result.outcome === 'accepted' ? 'info' : 'warn', event: 'voice_phone_mock_dispatched', outcome: result.outcome, call_id: callId, mock: row.id, questions: questions.length });
    return { status: result.outcome === 'accepted' || result.outcome === 'unknown' ? 202 : 502, body: { mockId: row.id, outcome: result.outcome } };
  } catch (e) {
    if (callId) d.unpin(callId);
    errorClass = (e as { name?: string })?.name || 'Error';
    d.log({ level: 'error', event: 'voice_phone_mock_request_failed', outcome: 'failure', error_class: errorClass, mock: row.id });
    throw e;
  } finally {
    // Never leave the number behind: ended rows are closed and cleared; a dialed call's number is cleared too.
    if (finalStatus) await d.store.markEnded(row.id, finalStatus, errorClass).catch((x: Error) => d.log({ level: 'error', event: 'voice_phone_mock_cleanup_failed', outcome: 'failure', error_class: x.name || 'DatabaseError', mock: row.id }));
    else await d.store.clearPhone(row.id).catch((x: Error) => d.log({ level: 'error', event: 'voice_phone_mock_cleanup_failed', outcome: 'failure', error_class: x.name || 'DatabaseError', mock: row.id }));
  }
}

async function studentFacts(enrollmentId: string, interviewId: string | null): Promise<{ firstName: string | null; interviewId: string | null; questions: unknown[] | null }> {
  const [p] = await sequelize.query<{ first_name: string | null }>("SELECT NULLIF(split_part(trim(full_name), ' ', 1), '') AS first_name FROM enrollments WHERE id = :e", { replacements: { e: enrollmentId }, type: QueryTypes.SELECT });
  const rows = await sequelize.query<{ id: string; questions: unknown[] | null }>(
    `SELECT id, questions FROM career_interviews WHERE enrollment_id = :e AND (CAST(:i AS uuid) IS NULL OR id = CAST(:i AS uuid))
      AND (starts_at IS NULL OR starts_at > NOW() - INTERVAL '1 day') ORDER BY (questions IS NULL), starts_at NULLS LAST, created_at LIMIT 1`,
    { replacements: { e: enrollmentId, i: interviewId }, type: QueryTypes.SELECT });
  return { firstName: p?.first_name ?? null, interviewId: rows[0]?.id ?? null, questions: rows[0]?.questions ?? null };
}

export function productionMockDeps(): MockDeps {
  return {
    config: () => loadVoiceConfig(),
    store,
    facts: studentFacts,
    provider: () => productionDirectProvider('conversation_relay'),
    gatewayDeps: mockGatewayDeps,
    authorize: authorizeVoiceCall,
    dispatch: dispatchAuthorized,
    insertCall: async (callId, rowId, refNo) => {
      await sequelize.query(
        `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, consent_ref, purpose, state, test_mode, direction)
         VALUES (:callId, :t, 'conversation_relay', :key, :ref, :consent, :purpose, 'dispatching', FALSE, 'outbound') ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
        { replacements: { callId, t: store.MOCK_TENANT_ID, key: `cp-mock:${rowId}`, ref: `career-prep-mock:${refNo}`, consent: `student-request:${rowId}`, purpose: store.MOCK_PURPOSE } });
    },
    setCallState: async (callId, state, errorClass) => {
      await sequelize.query("UPDATE voice_calls SET state = :s, error_class = :ec, updated_at = NOW() WHERE id = :id AND state = 'dispatching'", { replacements: { id: callId, s: state, ec: errorClass } });
    },
    pin: pinSession,
    unpin: unpinSession,
    log,
  };
}
