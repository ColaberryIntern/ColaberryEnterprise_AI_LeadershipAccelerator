/**
 * FJ3 pickup test calls against a REAL Postgres (the CI integration tier): the seeded draft is the script a call uses, a
 * retired one is not, the newest call of THIS job is found, and clicks at the same moment ring once. The carrier and the
 * gateway's authorize step are fakes, so nothing can dial.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts flyerPickupCall.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
import { randomUUID } from 'crypto';
import type { JobRow } from '../flyerJobTypes';

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[flyerPickupCall.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(120_000);

describeIfDb('pickup test calls against Postgres (FJ3)', () => {
  let sequelize: import('sequelize').Sequelize;
  let M: typeof import('../flyerPickupCall');
  let deps: import('../flyerPickupCall').PickupCallDeps;
  let store: typeof import('../../voice/profiles/profileStore');
  let seed: typeof import('../../../scripts/voice/seedPickupCheckAgent').runSeed;
  const dispatch = jest.fn(async (a: { dispatch: { callId: string } }) => ({ outcome: 'accepted', callId: a.dispatch.callId }));
  const jobA = randomUUID();
  const jobB = randomUUID();
  const job = (id: string): JobRow => ({ id, name: 'IT job', status: 'open', paid_at: null, created_at: new Date().toISOString(), area: null, budget_cents: null,
    pickup: { name: 'Sam Sample', store: null, address: null, order_ref: 'FX-4815', notes: null } });
  const cleanup = async () => {
    await sequelize.query(`DELETE FROM voice_calls WHERE idempotency_key LIKE 'testlab:flyer-pickup-${jobA}-%' OR idempotency_key LIKE 'testlab:flyer-pickup-${jobB}-%'`);
    await sequelize.query("UPDATE voice_agent_profiles SET active_version_id = NULL WHERE agent_key = 'flyer-pickup-check'");
    await sequelize.query("DELETE FROM voice_agent_versions WHERE profile_id IN (SELECT id FROM voice_agent_profiles WHERE agent_key = 'flyer-pickup-check')");
    await sequelize.query("DELETE FROM voice_agent_profiles WHERE agent_key = 'flyer-pickup-check'");
  };

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    await (await import('../../../db/ensureVoiceStudioSchema')).ensureVoiceStudioSchema();
    M = await import('../flyerPickupCall');
    store = await import('../../voice/profiles/profileStore');
    seed = (await import('../../../scripts/voice/seedPickupCheckAgent')).runSeed;
    const { loadVoiceConfig } = await import('../../voice/voiceConfig');
    const on = loadVoiceConfig({ VOICE_TEST_ENABLED: 'true', VOICE_TEST_ALLOWED_NUMBER: '+15555550142', VOICE_PUBLIC_BASE_URL: 'https://x.test', VOICE_WS_BASE_URL: 'wss://x.test' });
    const real = M.productionPickupCallDeps;
    deps = { ...real, testLab: () => ({ ...real.testLab(), config: () => on, ci: () => false, provider: () => ({}) as never, dispatch: dispatch as never, pin: () => undefined, log: () => undefined,
      authorize: (async () => ({ outcome: 'authorized', replay: false, dispatch: { callId: randomUUID() } })) as never }) };
    await cleanup();
  });
  afterAll(async () => { await cleanup(); await sequelize.close(); });

  it('uses the seeded draft; seeding again writes nothing; a retired script is not used', async () => {
    expect(await deps.agentVersion()).toBeNull();
    const first = await seed([], store);
    expect(first.out).toMatchObject({ draftCreated: true });
    expect((await seed(['--new-draft'], store)).out).toMatchObject({ draftCreated: false });
    expect(await deps.agentVersion()).toEqual({ id: first.out.versionId, version: 1, status: 'draft' });
    await sequelize.query("UPDATE voice_agent_versions SET status = 'retired' WHERE id = :id", { replacements: { id: first.out.versionId } });
    expect(await deps.agentVersion()).toBeNull();
    await sequelize.query("UPDATE voice_agent_versions SET status = 'draft' WHERE id = :id", { replacements: { id: first.out.versionId } });
  });

  it('five clicks at once ring once, and the page then sees that call on this job only', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => M.startPickupTestCall(job(jobA), null, 'admin', deps)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const won = results.find((r) => r.ok) as { call_id: string };
    expect(await deps.lastCall(jobA)).toMatchObject({ id: won.call_id, state: 'dispatching', ended_at: null, created_at: expect.stringMatching(/^\d{4}-.*Z$/) });
    expect(await deps.lastCall(jobB)).toBeNull();
    // The call record holds no order, name or number.
    const [rows] = await sequelize.query('SELECT * FROM voice_calls WHERE id = :id', { replacements: { id: won.call_id } });
    expect(JSON.stringify(rows)).not.toMatch(/Sam Sample|4815|5550142/);
  });

  it('a job gets 3 test calls a day, then a plain refusal', async () => {
    const end = () => sequelize.query(`UPDATE voice_calls SET state = 'completed', ended_at = NOW() WHERE idempotency_key LIKE 'testlab:flyer-pickup-${jobA}-%'`);
    for (let i = 2; i <= 3; i += 1) {
      await end();
      expect((await M.startPickupTestCall(job(jobA), (await deps.lastCall(jobA))?.id ?? null, 'admin', deps)).ok).toBe(true);
    }
    await end();
    expect(await M.startPickupTestCall(job(jobA), (await deps.lastCall(jobA))?.id ?? null, 'admin', deps)).toMatchObject({ ok: false, status: 429, error: expect.stringMatching(/3 test calls for today/) });
    expect(dispatch).toHaveBeenCalledTimes(3);
  });
});
