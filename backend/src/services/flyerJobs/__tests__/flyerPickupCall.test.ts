import { VersionContentSchema, renderCall } from '../../voice/profiles/versionContent';
import type { TestLabDeps } from '../../voice/testlab/testLabService';
import { loadVoiceConfig } from '../../voice/voiceConfig';
import { BLOCKER_TEXT, pickupCallView, runIdFor, startPickupTestCall, type PickupCallDeps, type PickupCallRow } from '../flyerPickupCall';
import type { JobRow } from '../flyerJobTypes';
import { fillPickupScript, pickupAgentContent, spokenName, spokenOrder } from '../pickupCallScript';

/** FJ3: the script, and the test call through the REAL startLiveTest with a fake carrier. Nothing here can dial. */
const TEST_NUMBER = '+15555550142';
const ON = loadVoiceConfig({ VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: TEST_NUMBER, VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test' });
const VID = '3a333333-3333-4333-8333-333333333333';
const NOW = new Date('2027-01-12T03:00:00Z'); // Jan 11, 9 PM Central
const job = (over: Partial<JobRow> = {}, pickup: Partial<JobRow['pickup']> = {}): JobRow => ({
  id: '0f1e0000-0000-4000-8000-00000000a001', name: 'Plano run', status: 'open', paid_at: null, created_at: '2027-01-11T00:00:00Z', area: 'Plano', budget_cents: null,
  pickup: { name: 'Sam Sample', store: 'Test print shop', address: '1 Sample St', order_ref: 'FX-4815', notes: null, ...pickup }, ...over,
});

function setup(over: { lab?: Partial<TestLabDeps>; calls?: Partial<PickupCallDeps>; content?: unknown } = {}) {
  const pinned: Array<{ profile: { greeting: string; system: string } }> = [];
  const rows: PickupCallRow[] = [];
  const dispatch = jest.fn(async (a: { dispatch: { callId: string } }) => ({ outcome: 'accepted', callId: a.dispatch.callId }));
  const authorize = jest.fn(async () => ({ outcome: 'authorized', replay: false, dispatch: { callId: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}` } }));
  const lab: TestLabDeps = {
    config: () => ON, ci: () => false, withLock: (fn) => fn(), countAttempts: async () => rows.length,
    countInFlight: async () => rows.filter((r) => !r.ended_at).length, gatewayDeps: () => ({}) as never, authorize: authorize as never,
    insertCall: async ({ callId }) => { rows.push({ id: callId, state: 'dispatching', error_class: null, created_at: NOW.toISOString(), ended_at: null }); },
    provider: () => ({}) as never, dispatch: dispatch as never, recordOutcome: async () => undefined, log: () => undefined,
    loadVersion: async (id) => ({ id, status: 'draft', agentKey: 'flyer-pickup-check', brandSlug: 'colaberry', content: 'content' in over ? over.content : pickupAgentContent() }),
    registeredTools: () => [], pin: ((_id: string, s: never) => { pinned.push(s); }) as never, unpin: () => undefined, ...over.lab,
  };
  const d: PickupCallDeps = { agentVersion: async () => ({ id: VID, version: 1, status: 'draft' }), lastCall: async () => rows[rows.length - 1] ?? null, testLab: () => lab, now: () => NOW, ...over.calls };
  return { d, rows, pinned, dispatch, authorize };
}

describe('the script', () => {
  it('passes the voice schema, says it is an AI first, and holds no tools', () => {
    const c = pickupAgentContent();
    expect(VersionContentSchema.safeParse(c).error).toBeUndefined();
    expect(c.tool_permissions).toEqual([]);
    expect(c.safety_policy.maxToolCallsPerCall).toBe(0);
  });
  it('carries every line Ali approved and every rule the voice tab added', () => {
    const r = renderCall(pickupAgentContent(), {});
    if (!r.ok) throw new Error(r.reason);
    expect(r.greeting).toMatch(/^Hi, this is Colaberry's AI assistant, calling about a print order for pickup\. The order number is .+\. Is it ready\?$/);
    for (const s of ['listed to pick it up', 'what they need to bring', 'What time do you close today?', "Thank you, that's all I needed.", "I can't do that on this call. Ali will follow up with you.",
      'voicemail', 'do not leave a message', 'say goodbye', 'Never state a price, a date or an outcome']) expect(r.system).toContain(s);
    expect(r.system).not.toMatch(/\{[a-z_]+\}/);
  });
  it.each([['FX-4815', 'F X, 4 8 1 5'], ['  10298 ', '1 0 2 9 8'], ['ab12cd', 'A B, 1 2, C D'], ['', null], [null, null], ['---', null], ['9'.repeat(31), null]])('reads order %p as %p', (ref, spoken) => {
    expect(spokenOrder(ref)).toBe(spoken);
  });
  it.each([['Sam Sample', 'Sam Sample'], ["Ana O'Neil-Ruiz", "Ana O'Neil-Ruiz"], ['José', 'José'], ['Sam {pickup_name}\n4155550100', 'Sam pickup name'], ['555', null], [null, null], ['a'.repeat(81), null]])('reads name %p as %p', (n, spoken) => {
    expect(spokenName(n)).toBe(spoken);
  });
  it('refuses to fill a script that no longer takes both details', () => {
    expect(fillPickupScript({ ...pickupAgentContent(), engine_config: {} }, 'A', 'B')).toBeNull();
    expect(fillPickupScript(null, 'A', 'B')).toBeNull();
  });
});

describe('startPickupTestCall', () => {
  it("speaks this job's order and name, to the approved test destination only", async () => {
    const x = setup();
    expect(await startPickupTestCall(job(), null, 'admin-1', x.d)).toMatchObject({ ok: true, outcome: 'accepted' });
    expect(x.pinned[0].profile.greeting).toContain('The order number is F X, 4 8 1 5. Is it ready?');
    expect(x.pinned[0].profile.system).toContain('Is Sam Sample listed to pick it up?');
    const asked = (x.authorize.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0];
    expect(asked).toMatchObject({ testMode: true, recipientRef: 'approved-destination:test-allowed', idempotencyKey: 'testlab:flyer-pickup-0f1e0000-0000-4000-8000-00000000a001-20270111:1' });
    expect(JSON.stringify(asked)).not.toMatch(/Sam Sample|4815|5550142/); // job details and numbers stay out of the call record
  });

  it.each<[string, JobRow, string]>([
    ['a paid job', job({ status: 'paid' }), BLOCKER_TEXT.paid],
    ['no order', job({}, { order_ref: null }), BLOCKER_TEXT.no_order],
    ['an order too long to read', job({}, { order_ref: '9'.repeat(40) }), BLOCKER_TEXT.order_unreadable],
    ['no pickup name', job({}, { name: null }), BLOCKER_TEXT.no_name],
  ])('%s: refused and nothing is dialed', async (_n, j, error) => {
    const x = setup();
    expect(await startPickupTestCall(j, null, 'a', x.d)).toEqual({ ok: false, status: 409, error });
    expect((await pickupCallView(j, x.d)).blocked).toBe(error);
    expect(x.authorize).not.toHaveBeenCalled();
    expect(x.dispatch).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0], number, RegExp]>([
    ['test mode off', { lab: { config: () => loadVoiceConfig({}) } }, 409, /turned off/],
    ['no script set up', { calls: { agentVersion: async () => null } }, 409, /not set up in Voice Studio/],
    ['a script that lost its fields', { content: { ...pickupAgentContent(), engine_config: {} } }, 409, /script is not valid/],
    ['another call running', { lab: { countInFlight: async () => 1 } }, 409, /still running/],
    ['another call starting', { lab: { withLock: async () => { throw Object.assign(new Error('busy'), { name: 'TestLockBusy' }); } } }, 409, /is starting/],
    ['the 4th call of the day', { lab: { countAttempts: async () => 3 } }, 429, /3 test calls for today/],
    ['outside calling hours', { lab: { authorize: (async () => ({ outcome: 'refused', reason: 'outside_call_hours' })) as never } }, 403, /outside calling hours/],
    ['a reason with no wording of its own', { lab: { authorize: (async () => ({ outcome: 'refused', reason: 'tenant_cap' })) as never } }, 403, /refused \(tenant cap\)\. Nothing was dialed/],
  ])('%s: refused in plain words and nothing is dialed', async (_n, over, status, error) => {
    const x = setup(over);
    const r = await startPickupTestCall(job(), null, 'a', x.d);
    expect(r).toMatchObject({ ok: false, status });
    expect((r as { error: string }).error).toMatch(error);
    expect(x.dispatch).not.toHaveBeenCalled();
  });

  it('a carrier refusal is a 502 that says so', async () => {
    const x = setup({ lab: { dispatch: (async () => ({ outcome: 'refused', errorClass: 'X' })) as never } });
    expect(await startPickupTestCall(job(), null, 'a', x.d)).toMatchObject({ ok: false, status: 502, error: expect.stringMatching(/phone company refused/) });
  });

  it('the same click sent twice dials once, even after the first call has ended', async () => {
    const x = setup();
    expect((await startPickupTestCall(job(), null, 'a', x.d)).ok).toBe(true);
    x.rows[0].ended_at = NOW.toISOString();
    expect(await startPickupTestCall(job(), null, 'a', x.d)).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/already made for this click/) });
    expect(x.dispatch).toHaveBeenCalledTimes(1);
    expect((await startPickupTestCall(job(), x.rows[0].id, 'a', x.d)).ok).toBe(true); // a new click after seeing the result
  });
});

it('the run is per job and Central day, and fits the Test Lab run id', () => {
  expect(runIdFor(job().id, NOW)).toMatch(/^[a-z0-9-]{6,64}$/);
  expect(runIdFor(job().id, NOW)).not.toBe(runIdFor(job().id, new Date('2027-01-12T06:30:00Z')));
});

it('the view always says live calls are off', async () => {
  const x = setup();
  expect(await pickupCallView(job(), x.d)).toEqual({ live_calls: false, blocked: null, script: { version: 1, status: 'draft' }, last_call: null });
});
