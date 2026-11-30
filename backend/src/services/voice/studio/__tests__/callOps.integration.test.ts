/**
 * AB2.3 call operations against a REAL Postgres (the CI integration tier): the live-call list holds only
 * in-progress calls on our engines, the transcript comes only from the post-call record, and a view or a
 * hang-up writes its audit row. The carrier is not called here (hangup is unit-tested with a fake).
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts callOps.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[callOps.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('voice call operations against Postgres (AB2.3)', () => {
  let sequelize: import('sequelize').Sequelize;
  let O: typeof import('../callOps');
  const T = '96666666-6666-4666-8666-666666666666';
  const LOG = '96666666-6666-4666-8666-6666666600aa';
  const id = (n: number) => `96666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
  const call = (n: number, engine: string, state: string, extra = '') => sequelize.query(
    `INSERT INTO voice_calls (id, tenant_id, engine, idempotency_key, recipient_ref, purpose, state, test_mode ${extra ? ', communication_log_id' : ''})
     VALUES ('${id(n)}', '${T}', '${engine}', 'ab23-${n}', 'r', 'interest', '${state}', FALSE ${extra ? `, '${extra}'` : ''})`);
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_calls WHERE tenant_id = '${T}'`);
    await sequelize.query(`DELETE FROM communication_logs WHERE id = '${LOG}'`);
    await sequelize.query("DELETE FROM audit_logs WHERE entity_type = 'voice_call' AND new_values->>'actor' = 'ab23-it'");
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await (await import('../../../../models/AuditLog')).default.sync();
    await sequelize.query(`CREATE TABLE IF NOT EXISTS communication_logs (
      id UUID PRIMARY KEY, lead_id INTEGER, channel VARCHAR(20) NOT NULL DEFAULT 'voice', status VARCHAR(30) NOT NULL DEFAULT 'pending',
      provider VARCHAR(50), provider_message_id VARCHAR(200), provider_response JSONB, metadata JSONB, created_at TIMESTAMPTZ DEFAULT NOW())`);
    O = await import('../callOps');
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('live calls: in-progress calls on Engine A and B only; ended and Synthflow calls are not listed', async () => {
    await call(1, 'conversation_relay', 'session_active');
    await call(2, 'openai_realtime', 'ringing');
    await call(3, 'conversation_relay', 'completed');
    await call(4, 'synthflow_legacy', 'session_active');
    const mine = (await O.productionCallOpsDeps().liveCalls()).filter((c) => c.id.startsWith('96666666')).map((c) => c.id).sort();
    expect(mine).toEqual([id(1), id(2)]);
  });

  it('transcript: read only from the post-call record; a view is audited; a call with no record has none', async () => {
    await sequelize.query(`INSERT INTO communication_logs (id, channel, status, provider_response) VALUES ('${LOG}', 'voice', 'sent', '{"transcript": "Caller: call me at 214 555 0187. Agent: will do."}'::jsonb)`);
    await call(5, 'conversation_relay', 'completed', LOG);
    const d = O.productionCallOpsDeps();
    const r = await O.readTranscript(id(5), 'ab23-it', d);
    expect(r).toEqual({ status: 200, body: { available: true, text: expect.stringContaining('<phone>') } });
    expect(JSON.stringify(r)).not.toContain('555');
    expect(await O.readTranscript(id(1), 'ab23-it', d)).toEqual({ status: 200, body: { available: false, reason: 'test_or_unlogged_call' } });
    expect(await O.readTranscript('96666666-6666-4666-8666-999999999999', 'ab23-it', d)).toEqual({ status: 404, body: { error: 'NotFound' } });
    const [rows] = await sequelize.query("SELECT action, entity_id, new_values FROM audit_logs WHERE entity_type = 'voice_call' AND new_values->>'actor' = 'ab23-it'") as [Array<{ action: string; entity_id: string; new_values: Record<string, unknown> }>, unknown];
    expect(rows).toEqual([{ action: 'voice_transcript_viewed', entity_id: id(5), new_values: { chars: expect.any(Number), actor: 'ab23-it' } }]);
    expect(JSON.stringify(rows)).not.toContain('Caller'); // the audit row never holds the words
  });

  it('lookup reads the call a hang-up needs; the audit writer records a hang-up', async () => {
    const d = O.productionCallOpsDeps();
    expect(await d.lookup(id(2))).toEqual({ engine: 'openai_realtime', state: 'ringing', provider_call_id: null });
    await d.audit('ab23-it', 'voice_call_hung_up', id(1), { state: 'session_active', engine: 'conversation_relay' });
    const [[n]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE entity_id = '${id(1)}' AND action = 'voice_call_hung_up'`) as [Array<{ n: number }>, unknown];
    expect(n.n).toBe(1);
  });
});
