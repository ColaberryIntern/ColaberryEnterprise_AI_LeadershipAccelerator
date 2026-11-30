/**
 * Career Prep phone mock interview (beta): a pilot student asks to be called; Engine A calls them and
 * asks their own interview questions. The first real (non-test) outbound path on the direct engine.
 *
 * Order (each step can only refuse; nothing dials before the last one):
 *   1. switches: VOICE_STUDIO_ENABLED and VOICE_CAREER_PREP_MOCK_ENABLED, valid config -> 404 when off
 *   2. the number: a US number the student typed or confirmed (their consent, stamped consent_at) -> 400
 *   3. per student: one mock in flight, at most 2 a day, nobody who said stop on a mock in 30 days -> 409/403
 *   4. questions from the student's own interview (fallback bank tops up to 3), first name for the greeting
 *   5. the gateway: kill switch, path, consent, 9 AM to 8 PM Central, at most 2 per number a day, the
 *      DAILY CAP across all students (VOICE_CAREER_PREP_MOCK_DAILY_CAP), atomic reservation
 *   6. the voice_calls row, the pinned interviewer session (in memory, never stored), ONE dispatch,
 *      no retry; an unknown outcome is reconciled, never redialed
 * The number is never logged or returned; it is cleared from the row when the call ends or is refused.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { isKillSwitchActiveStrict } from '../../launchSafety';
import { tapVoiceLog } from '../ops/opsMetrics';
import { authorizeVoiceCall, dispatchAuthorized, type GatewayDeps } from '../gateway/voiceGateway';
import { productionDirectProvider } from '../gateway/directEngineProvider';
import { reserveDial, transitionReservation } from '../gateway/voiceReservation';
import { pinSession, unpinSession } from '../rollout/callSessions';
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
    exemptionFor: async () => null,
    consentFor: async (req) => ((await store.consentGiven(refNo(req.recipientRef))) ? 'granted' : 'missing'),
    suppressedFor: async () => store.optedOutRecently(enrollmentId),
    resolveRoute: async () => ({ routeId: null, profileVersionId: INTERVIEWER_VERSION, engine: 'conversation_relay', fromNumberRef: FROM_NUMBER_REF, maxDurationSeconds: MAX_SECONDS,
      caps: { perDestination24h: PER_STUDENT_PER_DAY, perRoutePerDay: null, perTenantPerDay: c.VOICE_CAREER_PREP_MOCK_DAILY_CAP } }),
    reserve: reserveDial,
    transition: transitionReservation,
    log: (e) => log({ level: 'info', service: 'voice-gateway', ...e }),
  };
}

async function studentFacts(enrollmentId: string, interviewId: string | null): Promise<{ firstName: string | null; interviewId: string | null; questions: unknown[] | null }> {
  const [p] = await sequelize.query<{ first_name: string | null }>("SELECT NULLIF(split_part(trim(full_name), ' ', 1), '') AS first_name FROM enrollments WHERE id = :e", { replacements: { e: enrollmentId }, type: QueryTypes.SELECT });
  const rows = await sequelize.query<{ id: string; questions: unknown[] | null }>(
    `SELECT id, questions FROM career_interviews WHERE enrollment_id = :e AND (:i::uuid IS NULL OR id = :i::uuid)
      AND (starts_at IS NULL OR starts_at > NOW() - INTERVAL '1 day') ORDER BY (questions IS NULL), starts_at NULLS LAST, created_at LIMIT 1`,
    { replacements: { e: enrollmentId, i: interviewId }, type: QueryTypes.SELECT });
  return { firstName: p?.first_name ?? null, interviewId: rows[0]?.id ?? null, questions: rows[0]?.questions ?? null };
}

export async function requestPhoneMock(enrollmentId: string, body: { phone?: unknown; interviewId?: unknown }, c: VoiceConfig = loadVoiceConfig()): Promise<MockResult> {
  if (!mockAvailable(c)) return { status: 404, body: { error: 'NotAvailable' } };
  const phone = usE164(body.phone);
  if (!phone) return { status: 400, body: { error: 'ValidationError', reason: 'a US phone number is needed' } };
  const interviewId = typeof body.interviewId === 'string' && /^[0-9a-f-]{36}$/i.test(body.interviewId) ? body.interviewId : null;
  const recent = await store.countRecent(enrollmentId);
  if (recent.active > 0) return { status: 409, body: { error: 'MockInProgress' } };
  if (recent.today >= PER_STUDENT_PER_DAY) return { status: 429, body: { error: 'DailyLimit', limit: PER_STUDENT_PER_DAY } };
  const facts = await studentFacts(enrollmentId, interviewId);
  const questions = pickQuestions(facts.questions);
  const row = await store.insertRequest({ enrollmentId, interviewId: facts.interviewId, questions, phone });
  const provider = productionDirectProvider('conversation_relay');
  if ('error' in provider) { await store.markEnded(row.id, 'failed', 'ProviderUnavailable'); return { status: 503, body: { error: 'ProviderUnavailable' } }; }
  const deps = mockGatewayDeps(c, enrollmentId);
  const auth = await authorizeVoiceCall({
    contractVersion: 1, tenantId: store.MOCK_TENANT_ID, brandSlug: 'colaberry', path: store.MOCK_PATH, callType: 'practice_interview', profileId: INTERVIEWER_VERSION,
    recipientRef: `career-prep-mock:${row.refNo}`, idempotencyKey: `cp-mock:${row.id}`, consentRef: `student-request:${row.id}`, purpose: store.MOCK_PURPOSE,
    context: { mock: row.id, questions: questions.length }, testMode: false,
  }, deps);
  if (auth.outcome !== 'authorized') {
    await store.markEnded(row.id, 'refused', auth.reason);
    log({ level: 'warn', event: 'voice_phone_mock_refused', outcome: 'skipped', error_class: 'MockRefused', reason: auth.reason, mock: row.id });
    return { status: 403, body: { error: 'NotNow', reason: auth.reason } };
  }
  const callId = auth.dispatch.callId;
  await sequelize.query(
    `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, consent_ref, purpose, state, test_mode, direction)
     VALUES (:callId, :t, 'conversation_relay', :key, :ref, :consent, :purpose, 'dispatching', FALSE, 'outbound') ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
    { replacements: { callId, t: store.MOCK_TENANT_ID, key: `cp-mock:${row.id}`, ref: `career-prep-mock:${row.refNo}`, consent: `student-request:${row.id}`, purpose: store.MOCK_PURPOSE } });
  pinSession(callId, { profile: interviewerProfile(questions, facts.firstName), tools: [], agentKey: 'career-prep-interviewer', held: [] });
  await store.markDialing(row.id, callId);
  const result = await dispatchAuthorized(auth, provider, deps);
  if (result.outcome === 'refused' || result.outcome === 'blocked') {
    unpinSession(callId);
    const ec = 'errorClass' in result ? result.errorClass : result.reason;
    await sequelize.query("UPDATE voice_calls SET state = :s, error_class = :ec, updated_at = NOW() WHERE id = :id AND state = 'dispatching'", { replacements: { id: callId, s: result.outcome === 'blocked' ? 'blocked' : 'failed', ec: ec ?? null } });
    await store.markEnded(row.id, 'failed', ec ?? result.outcome);
  } else if (result.outcome === 'unknown') {
    await sequelize.query("UPDATE voice_calls SET state = 'dispatch_unknown', updated_at = NOW() WHERE id = :id AND state = 'dispatching'", { replacements: { id: callId } });
  }
  log({ level: result.outcome === 'accepted' ? 'info' : 'warn', event: 'voice_phone_mock_dispatched', outcome: result.outcome, call_id: callId, mock: row.id, questions: questions.length });
  return { status: result.outcome === 'accepted' || result.outcome === 'unknown' ? 202 : 502, body: { mockId: row.id, outcome: result.outcome } };
}
