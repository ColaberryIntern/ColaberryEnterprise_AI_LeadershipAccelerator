/**
 * AB3.3 post-call webhooks against a REAL Postgres (the CI integration tier). The ticket's acceptance:
 * a webhook receives a signed post-call event exactly once, and a failing endpoint lands in the dead letter.
 * The send is the REAL signing path (safeEgress.sendSigned) over a fake transport; the fake receiver recomputes
 * HMAC-SHA256 of "<timestamp>.<body>" with the hook's secret and compares it with X-Colaberry-Signature, as a
 * real receiver would. Everything else (enqueue, claim, mark) is production code against Postgres.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts postCallHookStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[postCallHookStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('post-call webhooks against Postgres (AB3.3)', () => {
  let sequelize: import('sequelize').Sequelize;
  let H: typeof import('../postCallHookStore');
  let D: typeof import('../postCallDelivery');
  const KEY = 'ab33-agent';
  const T = '97777777-7777-4777-8777-777777777777';
  const call = (n: number) => `97777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
  let profileId = '';
  let versionId = '';
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_webhook_deliveries WHERE hook_id IN (SELECT h.id FROM voice_post_call_hooks h JOIN voice_agent_profiles p ON p.id = h.profile_id WHERE p.agent_key = '${KEY}')`);
    await sequelize.query(`DELETE FROM voice_post_call_hooks WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key = '${KEY}')`);
    await sequelize.query(`DELETE FROM voice_calls WHERE tenant_id = '${T}'`);
    await sequelize.query(`DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key = '${KEY}')`);
    await sequelize.query(`DELETE FROM voice_agent_profiles WHERE agent_key = '${KEY}'`);
    await sequelize.query("DELETE FROM audit_logs WHERE entity_type = 'voice_hook' AND new_values->>'actor' = 'ab33-it'");
  };
  const endCall = (n: number, endedAgo = '0 seconds') => sequelize.query(
    `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, purpose, state, test_mode, profile_version_id, ended_at, duration_seconds)
     VALUES ('${call(n)}', '${T}', 'conversation_relay', 'ab33-${n}', 'r', 'test:smoke', 'completed', TRUE, '${versionId}', NOW() - INTERVAL '${endedAgo}', 30)`);

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await (await import('../../../../models/AuditLog')).default.sync();
    await sequelize.query(`CREATE TABLE IF NOT EXISTS communication_logs (id UUID PRIMARY KEY, lead_id INTEGER, channel VARCHAR(20) NOT NULL DEFAULT 'voice', status VARCHAR(30) NOT NULL DEFAULT 'pending',
      provider VARCHAR(50), provider_message_id VARCHAR(200), provider_response JSONB, metadata JSONB, created_at TIMESTAMPTZ DEFAULT NOW())`);
    H = await import('../postCallHookStore');
    D = await import('../postCallDelivery');
    await cleanup();
    const P = await import('../../profiles/profileStore');
    const { LEGACY_TENANT_ID } = await import('../../gateway/legacyFacade');
    const { firstDraftContent } = await import('../../studio/agentCreate');
    profileId = (await P.ensureProfile({ tenantId: LEGACY_TENANT_ID, brandSlug: 'colaberry', agentKey: KEY, name: 'AB33', direction: 'outbound' })).profile.id;
    versionId = (await P.createDraftVersion(profileId, firstDraftContent({ name: KEY, agentKey: KEY, brandSlug: 'colaberry', direction: 'outbound', prompt: 'You follow up with people. Be brief and kind.', engine: 'conversation_relay' }), 'author@x')).version.id;
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  const deps = (send: (url: string, payload: unknown, secret: string) => Promise<unknown>) => ({ ...H.productionDeliveryStore, send, redact: (t: string) => t, now: () => new Date(), log: () => undefined });

  it('a signed post-call event reaches the hook exactly once; calls that ended before the hook are not sent', async () => {
    await endCall(1, '2 hours'); // ended BEFORE the hook existed
    const made = await H.postCallHookStore.create(profileId, { endpointUrl: 'https://hooks.example.com/ended', includeTranscript: false }, 'ab33-it');
    expect(made).toMatchObject({ created: true, signingSecret: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const secret = (made as { signingSecret: string }).signingSecret;
    await endCall(2);
    const received: unknown[] = [];
    const E = await import('../safeEgress');
    const { createHmac } = await import('crypto');
    const receiver: import('../safeEgress').EgressTransport = {
      post: async (u, headers, body) => {
        expect(u.hostname).toBe('hooks.example.com');
        const expected = createHmac('sha256', secret).update(`${headers['X-Colaberry-Timestamp']}.${body}`).digest('hex');
        expect(headers['X-Colaberry-Signature']).toBe(expected); // the receiver's own verification
        received.push(JSON.parse(body));
        return { status: 200, body: '' };
      },
    };
    const send = (url: string, payload: unknown, s: string) => E.sendSigned(url, payload, s,
      { allow: E.allowedHosts('hooks.example.com'), transport: receiver, resolve: async () => [{ address: '93.184.216.34', family: 4 }], now: Date.now, timeoutMs: 5000 });
    const first = await D.runPostCallHooks(deps(send));
    expect(first).toMatchObject({ enqueued: 1, delivered: 1 });
    expect(await D.runPostCallHooks(deps(send))).toMatchObject({ enqueued: 0, delivered: 0 }); // a second sweep sends nothing
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ event: 'call.ended', delivery_id: expect.any(String), call: { id: call(2), agent_key: KEY, test: true, duration_seconds: 30 } });
    const sent = received[0] as { call: { started_at: string; ended_at: string } };
    expect(sent.call.ended_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/); // ISO 8601 UTC
    // No phone-number shape anywhere once the UUIDs and timestamps are removed.
    expect(JSON.stringify(received[0]).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '')).not.toMatch(/\d{7,}/);
    const listed = await H.postCallHookStore.list(profileId);
    expect(Object.keys(listed[0])).not.toContain('signing_secret');
  });

  it('a failing endpoint is retried with backoff and ends in the dead letter, which an admin can requeue', async () => {
    await sequelize.query(`UPDATE voice_post_call_hooks SET status = 'disabled' WHERE profile_id = '${profileId}'`);
    const failing = await H.postCallHookStore.create(profileId, { endpointUrl: 'https://hooks.example.com/broken', includeTranscript: false }, 'ab33-it');
    await endCall(3);
    const send = async () => { throw Object.assign(new Error('500'), { errorClass: 'UpstreamStatus' }); };
    for (let i = 0; i < 5; i += 1) {
      await D.runPostCallHooks(deps(send)); // eslint-disable-line no-await-in-loop
      await sequelize.query(`UPDATE voice_webhook_deliveries SET next_attempt_at = NOW() WHERE hook_id = '${(failing as { id: string }).id}'`); // eslint-disable-line no-await-in-loop
    }
    const [[d]] = await sequelize.query(`SELECT id, status, attempts, last_error_class FROM voice_webhook_deliveries WHERE hook_id = '${(failing as { id: string }).id}'`) as [Array<{ id: string; status: string; attempts: number; last_error_class: string }>, unknown];
    expect(d).toMatchObject({ status: 'dead', attempts: 5, last_error_class: 'UpstreamStatus' });
    expect(await D.runPostCallHooks(deps(send))).toMatchObject({ failed: 0, dead: 0 }); // a dead letter is not retried by itself
    expect(await H.postCallHookStore.requeue(profileId, d.id, 'ab33-it')).toBe(true);
    const [[again]] = await sequelize.query(`SELECT status, attempts FROM voice_webhook_deliveries WHERE id = '${d.id}'`) as [Array<{ status: string; attempts: number }>, unknown];
    expect(again).toEqual({ status: 'pending', attempts: 0 });
    expect((await H.postCallHookStore.deliveries(profileId)).find((x) => x.id === d.id)).toMatchObject({ status: 'pending' });
  });

  it('two sweeps at once never claim the same delivery (lease + SKIP LOCKED)', async () => {
    await sequelize.query(`UPDATE voice_post_call_hooks SET status = 'active' WHERE profile_id = '${profileId}'`);
    await endCall(4);
    await H.productionDeliveryStore.enqueue();
    const [a, b] = await Promise.all([H.productionDeliveryStore.claimDue(50), H.productionDeliveryStore.claimDue(50)]);
    const ids = [...a, ...b].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
