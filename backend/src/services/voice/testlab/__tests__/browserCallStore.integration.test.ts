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

  it('a browser relay call is answered with NO <Connect action> (no hand-off); a phone test call keeps it', async () => {
    // The action route checks the phone number we own, which a browser call does not have: with an action,
    // Twilio would get a 400 when the session ends and speak an application error to the admin.
    const env = { VOICE_PUBLIC_BASE_URL: process.env.VOICE_PUBLIC_BASE_URL, VOICE_WS_BASE_URL: process.env.VOICE_WS_BASE_URL };
    process.env.VOICE_PUBLIC_BASE_URL = 'https://voice.example.test';
    process.env.VOICE_WS_BASE_URL = 'wss://voice.example.test';
    const PHONE = '7c000000-0000-4000-8000-00000000ab34';
    try {
      const { pinSession, unpinSession } = await import('../../rollout/callSessions');
      const { connectTwimlFor } = await import('../../engines/voiceRuntime');
      const spec = { profile: { versionId: '3a333333-3333-4333-8333-333333333333', greeting: "Hi. I'm an AI assistant.", system: 'Be brief.', language: 'en-US', maxToolCalls: 5 }, tools: [], agentKey: 'program-helper', held: [] };
      await S.insertBrowserCall({ callId: B, engine: 'conversation_relay', idempotencyKey: `testlab:${RUN}:3`, profileVersionId: spec.profile.versionId });
      await sequelize.query(`INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, purpose, state, test_mode) VALUES ('${PHONE}', '00000000-0000-4000-8000-0000000007e5', 'conversation_relay', 'testlab:${RUN}-phone:1', 'approved-destination:test-allowed', 'test:smoke', 'dispatching', TRUE)`);
      pinSession(B, spec as never); pinSession(PHONE, spec as never);
      const browser = await connectTwimlFor(B);
      const phone = await connectTwimlFor(PHONE);
      unpinSession(B); unpinSession(PHONE);
      expect(browser).toContain('<ConversationRelay');
      expect(browser).not.toContain('action=');
      expect(phone).toContain('action="https://voice.example.test/api/webhook/voice/twilio/connect-action?ref=');
    } finally {
      process.env.VOICE_PUBLIC_BASE_URL = env.VOICE_PUBLIC_BASE_URL; process.env.VOICE_WS_BASE_URL = env.VOICE_WS_BASE_URL;
      if (env.VOICE_PUBLIC_BASE_URL === undefined) delete process.env.VOICE_PUBLIC_BASE_URL;
      if (env.VOICE_WS_BASE_URL === undefined) delete process.env.VOICE_WS_BASE_URL;
      await sequelize.query(`DELETE FROM voice_calls WHERE id IN ('${PHONE}', '${B}')`);
    }
  });

  it('cancel closes a row whose browser never connected, once; such a row does not count toward the 24-hour cap', async () => {
    const before = await S.countBrowserTests24h();
    await S.insertBrowserCall({ callId: B, engine: 'openai_realtime', idempotencyKey: `testlab:${RUN}:2`, profileVersionId: '3a333333-3333-4333-8333-333333333333' });
    expect(await S.countBrowserTests24h()).toBe(before + 1);
    expect(await S.cancelIfWaiting(B)).toBe(true);
    expect(await S.countBrowserTests24h()).toBe(before);
    expect(await S.cancelIfWaiting(B)).toBe(false);
    expect(await S.browserWaiting(B, 180)).toBeNull();
    const [[row]] = await sequelize.query(`SELECT state, state_reason FROM voice_calls WHERE id = '${B}'`) as [Array<Record<string, unknown>>, unknown];
    expect(row).toEqual({ state: 'canceled', state_reason: 'browser_not_connected' });
  });
});
