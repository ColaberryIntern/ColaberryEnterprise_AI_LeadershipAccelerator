/**
 * The post-call sweep's batch against a REAL Postgres: Career Prep phone mocks (which never get a
 * communication log) must not fill the bounded batch and starve real calls of their safety net.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts sweepBatch.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[sweepBatch.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('post-call sweep batch against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let R: typeof import('../directCompletionRuntime');
  const T = '7f666666-6666-4666-8666-666666666666';
  const wipe = async () => { await sequelize.query(`DELETE FROM voice_calls WHERE tenant_id = '${T}'`); };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    await sequelize.query(`CREATE TABLE IF NOT EXISTS communication_logs (
      id UUID PRIMARY KEY, lead_id INTEGER, channel VARCHAR(20) NOT NULL DEFAULT 'voice', status VARCHAR(30) NOT NULL DEFAULT 'pending',
      provider VARCHAR(50), provider_message_id VARCHAR(200), provider_response JSONB, metadata JSONB, created_at TIMESTAMPTZ DEFAULT NOW())`);
    R = await import('../directCompletionRuntime');
  });
  beforeEach(wipe);
  afterAll(async () => { await wipe(); await sequelize.close(); });

  it('25 ended phone mocks and 1 ended real call: the batch of 20 holds the real call and no mock', async () => {
    await sequelize.query(`INSERT INTO voice_calls (tenant_id, engine, idempotency_key, recipient_ref, purpose, state, ended_at)
      SELECT '${T}', 'conversation_relay', 'mock-' || g, 'career-prep-mock:' || g, 'career_prep_phone_mock', 'completed', NOW() - INTERVAL '3 hours' - (g || ' minutes')::interval
      FROM generate_series(1, 25) g`);
    const [[real]] = await sequelize.query(`INSERT INTO voice_calls (tenant_id, engine, idempotency_key, recipient_ref, purpose, state, ended_at)
      VALUES ('${T}', 'conversation_relay', 'real-1', 'lead:7', 'interest', 'completed', NOW() - INTERVAL '10 minutes') RETURNING id`) as [Array<{ id: string }>, unknown];
    const batch = (await R.uncompletedCalls(20)).map((r) => r.id);
    const [[{ n }]] = await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_calls WHERE tenant_id = '${T}' AND id IN (${batch.length ? batch.map((b) => `'${b}'`).join(',') : 'NULL'}) AND purpose = 'career_prep_phone_mock'`) as [Array<{ n: number }>, unknown];
    expect(batch).toContain(real.id);
    expect(n).toBe(0);
  });
});
