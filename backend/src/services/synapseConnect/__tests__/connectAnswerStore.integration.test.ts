/**
 * SC3.5 integration tier: sequelizeAnswerStore against real Postgres. The one property a memory store cannot prove is
 * the atomic model-call claim: ten parallel claims on one session must give exactly MODEL_CALLS_PER_SESSION wins.
 * Also: answer and selection round-trip through JSONB, and a full answer/select pass through the service.
 *
 * Running it: CI's integration tier (scripts/ci/runIntegrationSuites.js) gives this suite its own database. Locally:
 *   docker run --rm -d --name pg-sc-answer -p 55453:5432 -e POSTGRES_PASSWORD=pw postgres:16-alpine
 *   DATABASE_URL=postgres://postgres:pw@localhost:55453/postgres npx jest connectAnswerStore.integration
 * With no DATABASE_URL the suite SKIPS and says so. Never point it at production: it creates and truncates a table.
 */
export {};

jest.setTimeout(120_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[connectAnswerStore.integration] SKIPPED: no DATABASE_URL. It is NOT evidence the store is atomic unless it ran.');
}

describeIfDb('sequelizeAnswerStore against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let svc: typeof import('../connectAnswerService');
  let matcher: typeof import('../expressMatcher');
  let seq = 0;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    const { ConnectSession } = await import('../../../models/synapseConnectModels');
    svc = await import('../connectAnswerService');
    matcher = await import('../expressMatcher');
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(ConnectSession.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = {
        type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}),
      };
    }
    await sequelize.getQueryInterface().createTable(ConnectSession.getTableName() as string, attrs as never);
  });
  afterAll(async () => { await sequelize.close(); });

  async function newSession(): Promise<string> {
    seq += 1;
    const id = `5e550000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
    await sequelize.query(
      `INSERT INTO connect_sessions (id, field_lead_source_id, correlation_id, model_calls, created_at, updated_at)
       VALUES (:id, '0f1e0000-0000-4000-8000-000000000001', '7c0e0000-0000-4000-8000-000000000001', 0, NOW(), NOW())`,
      { replacements: { id } },
    );
    return id;
  }

  it('ten parallel claims on one session give exactly three wins', async () => {
    const id = await newSession();
    const wins = await Promise.all(Array.from({ length: 10 }, () => svc.sequelizeAnswerStore.claimModelCall(id)));
    expect(wins.filter(Boolean)).toHaveLength(svc.MODEL_CALLS_PER_SESSION);
    expect((await svc.sequelizeAnswerStore.find(id))?.model_calls).toBe(svc.MODEL_CALLS_PER_SESSION);
  });

  it('a claim on an unknown session is false', async () => {
    expect(await svc.sequelizeAnswerStore.claimModelCall('5e550000-0000-4000-8000-0000000000ff')).toBe(false);
  });

  it('answer then select through the service, stored and replayed from Postgres', async () => {
    const id = await newSession();
    const analyze = jest.fn(async (answer: string) => ({ result: matcher.matchAnswer(answer), analyzer: 'model' as const, reason: null }));
    const deps = { store: svc.sequelizeAnswerStore, analyze };
    const text = 'We are a construction company in Plano with 40 people. Our estimates take forever.';
    const first = await svc.answerSession(id, text, '7c0e0000-0000-4000-8000-000000000009', deps);
    const again = await svc.answerSession(id, text, '7c0e0000-0000-4000-8000-000000000009', deps);
    expect(first.status).toBe('ok');
    expect(again).toMatchObject({ status: 'ok', replay: true });
    if (first.status === 'ok' && again.status === 'ok') expect(again.opportunities).toEqual(first.opportunities);
    expect(analyze).toHaveBeenCalledTimes(1);
    const picked = await svc.selectOpportunity(id, { key: 'construction.faster_estimates' }, deps);
    expect(picked.status).toBe('ok');
    const [row] = await sequelize.query<{ selected_key: string; analyzer: string; answer_text: string }>(
      'SELECT selected_key, analyzer, answer_text FROM connect_sessions WHERE id = :id', { replacements: { id }, type: 'SELECT' as never },
    );
    expect(row).toEqual({ selected_key: 'construction.faster_estimates', analyzer: 'model', answer_text: text });
  });
});
