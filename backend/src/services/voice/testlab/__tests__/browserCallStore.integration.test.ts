/**
 * AB3.4 browser test call storage against a REAL Postgres (the CI integration tier): a browser test is an
 * ordinary Test Lab row (it counts as in flight and toward the run's attempts), its CallSid binds once, the
 * status callback finds it by that CallSid, a finished status closes it, and cancel never touches a connected call.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts browserCallStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[browserCallStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('browser test calls against Postgres (AB3.4)', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../browserCallStore');
  let lab: import('../testLabService').TestLabDeps;
  const A = '7a000000-0000-4000-8000-00000000ab34';
  const B = '7b000000-0000-4000-8000-00000000ab34';
  const SID = 'CA' + 'ab34'.repeat(8);
  const OTHER = 'CA' + 'cd56'.repeat(8);
  const RUN = 'ab34-it-run';
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_call_events WHERE call_id IN ('${A}', '${B}')`);
    await sequelize.query(`DELETE FROM voice_calls WHERE id IN ('${A}', '${B}')`);
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    S = await import('../browserCallStore');
    lab = (await import('../testLabService')).productionTestLabDeps();
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('a browser test is a Test Lab row: in flight, counted per run, bound once, found by CallSid, closed by its final status', async () => {
    const inFlightBefore = await lab.countInFlight();
    await S.insertBrowserCall({ callId: A, engine: 'conversation_relay', idempotencyKey: `testlab:${RUN}:1`, profileVersionId: '3a333333-3333-4333-8333-333333333333' });
    await S.insertBrowserCall({ callId: B, engine: 'conversation_relay', idempotencyKey: `testlab:${RUN}:1`, profileVersionId: '3a333333-3333-4333-8333-333333333333' }); // same attempt: no second row
    expect(await lab.countAttempts(RUN)).toBe(1);
    expect(await lab.countInFlight()).toBe(inFlightBefore + 1);

    expect(await S.browserWaiting(A, 180)).toEqual({ engine: 'conversation_relay', maxSeconds: 180 }); // no version row: the test cap
    expect(await S.browserCallForSid(SID)).toBeNull();
    expect(await S.bindCallSid(A, SID)).toBe(true);
    expect(await S.bindCallSid(A, SID)).toBe(true); // Twilio redelivery
    expect(await S.bindCallSid(A, OTHER)).toBe(false); // never re-bound
    expect(await S.browserWaiting(A, 180)).toBeNull(); // connected: not waiting any more
    expect(await S.browserCallForSid(SID)).toBe(A);
    expect(await S.browserCallForSid('not-a-sid')).toBeNull();
    expect(await S.cancelIfWaiting(A)).toBe(false); // a connected call is never canceled

    const { appendCallEvents, recomputeCall } = await import('../../twilio/voiceCallStore');
    const { twilioStatusToEvents } = await import('../../twilio/twilioStatusMap');
    await appendCallEvents(twilioStatusToEvents(A, { CallSid: SID, CallStatus: 'completed', CallDuration: '42', SequenceNumber: '0' }, new Date().toISOString()));
    await recomputeCall(A);
    const [[row]] = await sequelize.query(`SELECT state, test_mode, purpose, recipient_ref FROM voice_calls WHERE id = '${A}'`) as [Array<Record<string, unknown>>, unknown];
    expect(row).toEqual({ state: 'completed', test_mode: true, purpose: 'test:browser', recipient_ref: 'browser:console' });
    expect(await lab.countInFlight()).toBe(inFlightBefore);
  });

  it('cancel closes a row whose browser never connected, once', async () => {
    await S.insertBrowserCall({ callId: B, engine: 'openai_realtime', idempotencyKey: `testlab:${RUN}:2`, profileVersionId: '3a333333-3333-4333-8333-333333333333' });
    expect(await S.cancelIfWaiting(B)).toBe(true);
    expect(await S.cancelIfWaiting(B)).toBe(false);
    expect(await S.browserWaiting(B, 180)).toBeNull();
    const [[row]] = await sequelize.query(`SELECT state, state_reason FROM voice_calls WHERE id = '${B}'`) as [Array<Record<string, unknown>>, unknown];
    expect(row).toEqual({ state: 'canceled', state_reason: 'browser_not_connected' });
  });
});
