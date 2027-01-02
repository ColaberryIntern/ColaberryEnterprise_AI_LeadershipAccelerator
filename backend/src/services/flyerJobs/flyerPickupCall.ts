import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { LEGACY_TENANT_ID } from '../voice/gateway/legacyFacade';
import { TEST_TENANT_ID, productionTestLabDeps, startLiveTest, type TestLabDeps } from '../voice/testlab/testLabService';
import type { JobRow } from './flyerJobTypes';
import { PICKUP_AGENT_KEY, fillPickupScript, spokenName, spokenOrder } from './pickupCallScript';

/**
 * The pickup check by phone (FJ3), TEST CALLS ONLY. A click rings the server's own test number through the Voice Test
 * Lab (startLiveTest), which takes no phone number from anyone; the order number and pickup name come from the saved job.
 * Nothing here can call a shop: no shop phone number is stored, and the live dialing path is not connected (Ali's decision).
 *
 * Failure answers: every refusal is explained and nothing is dialed. There is no retry: one click is at most one dial.
 * Double clicks: the Test Lab allows one starting or running test call at a time, and a click must name the last call
 * the page knew about, so a repeated or stale click is refused. Limits: 3 test calls per job per day, 180 seconds each.
 */
export interface AgentVersionRef { id: string; version: number; status: 'draft' | 'approved' | 'published' }
export interface PickupCallRow { id: string; state: string; error_class: string | null; created_at: string; ended_at: string | null }

export interface PickupCallDeps {
  /** The newest script that is not retired (a draft is fine: testing it is the point), or null when none was set up. */
  agentVersion: () => Promise<AgentVersionRef | null>;
  /** The job's newest test call, or null. */
  lastCall: (jobId: string) => Promise<PickupCallRow | null>;
  testLab: () => TestLabDeps;
  now: () => Date;
}

export type Blocker = 'paid' | 'no_order' | 'order_unreadable' | 'no_name' | 'test_off' | 'no_agent';
export const BLOCKER_TEXT: Record<Blocker, string> = {
  paid: 'This job is paid, so there is nothing left to check.',
  no_order: 'Save the order reference under Pickup first.',
  order_unreadable: 'The order reference is too long to read out. Save only the order number under Pickup.',
  no_name: 'Save the pickup name under Pickup first.',
  test_off: 'Test calls are turned off on the server.',
  no_agent: 'The call script is not set up in Voice Studio yet.',
};

const REFUSAL_TEXT: Record<string, string> = {
  test_starting: 'Another test call is starting. Wait for it to end.',
  another_test_in_flight: 'Another test call is still running. Wait for it to end.',
  attempts_exhausted: 'This job has used its 3 test calls for today.',
  destination_cap: 'The test number has had its 3 calls for today.',
  outside_call_hours: 'It is outside calling hours. Try again during the day.',
  outside_recipient_hours: 'It is outside calling hours. Try again during the day.',
  kill_switch_active: 'All calling is switched off on the server.',
  test_mode_disabled: BLOCKER_TEXT.test_off,
  suppressed: 'The last test call asked us to stop calling, so there are no more today.',
  version_content_invalid: 'The saved call script is not valid. Check it in Voice Studio.',
};
const refusalText = (reason: unknown): string =>
  REFUSAL_TEXT[String(reason)] ?? `The test call was refused (${String(reason ?? 'no reason given').replace(/_/g, ' ')}). Nothing was dialed.`;

/** What stops a test call for this job right now, before anything is asked of the voice system. */
export function jobBlocker(job: JobRow): Blocker | null {
  if (job.status === 'paid') return 'paid';
  if (!job.pickup.order_ref) return 'no_order';
  if (!spokenOrder(job.pickup.order_ref)) return 'order_unreadable';
  if (!spokenName(job.pickup.name)) return 'no_name';
  return null;
}

const testingOn = (lab: TestLabDeps): boolean => {
  const c = lab.config();
  return c.valid && c.VOICE_TEST_ENABLED && Boolean(c.VOICE_TEST_ALLOWED_NUMBER);
};

export async function pickupCallView(job: JobRow, d: PickupCallDeps) {
  const [agent, last] = await Promise.all([d.agentVersion(), d.lastCall(job.id)]);
  const blocker = jobBlocker(job) ?? (!testingOn(d.testLab()) ? 'test_off' : !agent ? 'no_agent' : null);
  return {
    live_calls: false as const,
    blocked: blocker ? BLOCKER_TEXT[blocker] : null,
    script: agent ? { version: agent.version, status: agent.status } : null,
    last_call: last,
  };
}

/** One run per job per Central day, so the Test Lab's "3 per run" limit is 3 per job per day. */
export function runIdFor(jobId: string, now: Date): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).replace(/-/g, '');
  return `flyer-pickup-${jobId}-${day}`;
}

export type StartResult = { ok: true; call_id: string; outcome: string } | { ok: false; status: number; error: string };

export async function startPickupTestCall(job: JobRow, lastCallId: string | null, operatorId: string, d: PickupCallDeps): Promise<StartResult> {
  const refuse = (status: number, error: string): StartResult => ({ ok: false, status, error });
  const blocker = jobBlocker(job);
  if (blocker) return refuse(409, BLOCKER_TEXT[blocker]);
  const lab = d.testLab();
  if (!testingOn(lab)) return refuse(409, BLOCKER_TEXT.test_off);
  const agent = await d.agentVersion();
  if (!agent) return refuse(409, BLOCKER_TEXT.no_agent);
  if (((await d.lastCall(job.id))?.id ?? null) !== lastCallId) return refuse(409, 'A test call was already made for this click. Look at its result before making another.');

  const order = spokenOrder(job.pickup.order_ref) as string;
  const name = spokenName(job.pickup.name) as string;
  const load = lab.loadVersion;
  const r = await startLiveTest(
    { runId: runIdFor(job.id, d.now()), destinationId: 'test-allowed', engine: 'conversation_relay', script: 'smoke', confirm: true, versionId: agent.id },
    operatorId,
    { ...lab,
      loadVersion: load && (async (id) => {
        const stored = await load(id);
        // A script without both fields fails the Test Lab's own content check, so it is refused before anything is reserved.
        return stored && { ...stored, content: fillPickupScript(stored.content, order, name) };
      }) },
  );
  if (r.status === 202) return { ok: true, call_id: String(r.body.callId), outcome: String(r.body.outcome) };
  if (r.status === 502) return refuse(502, 'The phone company refused the test call. Try again in a few minutes.');
  return refuse(r.status === 400 || r.status === 404 ? 409 : r.status, refusalText(r.body.reason));
}

export const productionPickupCallDeps: PickupCallDeps = {
  agentVersion: async () => (await sequelize.query<AgentVersionRef>(
    `SELECT v.id, v.version, v.status FROM voice_agent_versions v JOIN voice_agent_profiles p ON p.id = v.profile_id
      WHERE p.tenant_id = :t AND p.agent_key = :k AND p.direction = 'outbound' AND v.status IN ('draft','approved','published')
      ORDER BY v.version DESC LIMIT 1`,
    { replacements: { t: LEGACY_TENANT_ID, k: PICKUP_AGENT_KEY }, type: QueryTypes.SELECT }))[0] ?? null,
  lastCall: async (jobId) => {
    const [r] = await sequelize.query<Omit<PickupCallRow, 'created_at' | 'ended_at'> & { created_at: Date; ended_at: Date | null }>(
      `SELECT id, state, error_class, created_at, ended_at FROM voice_calls
        WHERE tenant_id = :t AND test_mode = TRUE AND idempotency_key LIKE :k ORDER BY created_at DESC LIMIT 1`,
      { replacements: { t: TEST_TENANT_ID, k: `testlab:flyer-pickup-${jobId}-%` }, type: QueryTypes.SELECT });
    return r ? { ...r, created_at: new Date(r.created_at).toISOString(), ended_at: r.ended_at ? new Date(r.ended_at).toISOString() : null } : null;
  },
  testLab: productionTestLabDeps,
  now: () => new Date(),
};
