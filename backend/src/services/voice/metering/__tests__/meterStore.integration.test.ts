/**
 * The call meter's writes against a REAL Postgres (the CI integration tier).
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts meterStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[meterStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('call meter writes against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../meterStore');
  const T = '7f222222-2222-4222-8222-222222222222';
  let callId = '';
  const logs: Record<string, unknown>[] = [];
  const settle = () => new Promise((r) => setTimeout(r, 150));
  const turns = async () => (await sequelize.query(`SELECT turn_index, speaker, first_audio_latency_ms, interrupted, tenant_id FROM voice_turns WHERE call_id = '${callId}' ORDER BY turn_index`))[0];
  const usage = async () => (await sequelize.query(`SELECT provider, unit, quantity::float AS quantity, unit_price_usd, measured, tenant_id FROM voice_usage WHERE call_id = '${callId}' ORDER BY unit`))[0];

  beforeAll(async () => {
    ({ sequelize } = await import('../../../../config/database'));
    await (await import('../../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    S = await import('../meterStore');
  });
  beforeEach(async () => {
    logs.length = 0;
    await sequelize.query(`DELETE FROM voice_calls WHERE tenant_id = '${T}'`);
    callId = ((await sequelize.query(`INSERT INTO voice_calls (tenant_id, engine, idempotency_key, recipient_ref, purpose) VALUES ('${T}', 'openai_realtime', 'meter-1', 'lead:1', 't') RETURNING id`)) as [Array<{ id: string }>, unknown])[0][0].id;
  });
  afterAll(async () => { await sequelize.query(`DELETE FROM voice_calls WHERE tenant_id = '${T}'`); await sequelize.close(); });

  it('turns and usage land under the call\'s own tenant; replaying both changes nothing', async () => {
    const sink = S.meterSinkFor(callId, (l) => logs.push(l));
    const write = () => {
      sink.turn({ turnIndex: 0, speaker: 'caller', startedAt: new Date(), endedAt: new Date(), firstAudioLatencyMs: null, interrupted: false });
      sink.turn({ turnIndex: 1, speaker: 'agent', startedAt: new Date(), endedAt: new Date(), firstAudioLatencyMs: 640, interrupted: true });
      sink.usage([{ provider: 'openai_realtime', unit: 'output_audio_tokens', quantity: 812 }, { provider: 'openai_realtime', unit: 'input_text_tokens', quantity: 1500.5 }]);
    };
    write(); await settle();
    write(); await settle(); // a replay: same keys
    expect(await turns()).toEqual([
      { turn_index: 0, speaker: 'caller', first_audio_latency_ms: null, interrupted: false, tenant_id: T },
      { turn_index: 1, speaker: 'agent', first_audio_latency_ms: 640, interrupted: true, tenant_id: T },
    ]);
    expect(await usage()).toEqual([
      { provider: 'openai_realtime', unit: 'input_text_tokens', quantity: 1500.5, unit_price_usd: null, measured: true, tenant_id: T },
      { provider: 'openai_realtime', unit: 'output_audio_tokens', quantity: 812, unit_price_usd: null, measured: true, tenant_id: T },
    ]);
    expect(logs).toEqual([]);
  });

  it('a write for a call that does not exist inserts nothing and is not an error', async () => {
    const ghost = '00000000-0000-4000-8000-00000000dead';
    S.meterSinkFor(ghost, (l) => logs.push(l)).usage([{ provider: 'openai', unit: 'input_tokens', quantity: 5 }]);
    await settle();
    expect((await sequelize.query(`SELECT COUNT(*)::int AS n FROM voice_usage WHERE call_id = '${ghost}'`))[0]).toEqual([{ n: 0 }]);
    expect(logs).toEqual([]);
  });

  it('the database itself refuses a second total for the same call, provider and unit', async () => {
    const ins = `INSERT INTO voice_usage (tenant_id, call_id, provider, unit, quantity) VALUES ('${T}', '${callId}', 'openai', 'input_tokens', 1)`;
    await sequelize.query(ins);
    await expect(sequelize.query(ins)).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError', parent: { constraint: 'voice_usage_call_unit_uq' } });
  });
});
