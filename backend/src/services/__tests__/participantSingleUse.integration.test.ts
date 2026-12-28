/**
 * SC8.3a integration tier: every portal sign-in link works ONCE, against real Postgres. verifyMagicLink spends the
 * token with one conditional UPDATE (participantService.ts); this suite proves the database does what the unit tests
 * (verifyMagicLinkSingleUse.test.ts) can only assert about the query: a second use finds nothing, two simultaneous
 * uses issue exactly one session, the expiry edge is exact, and a re-sent link after a use is a new token that works.
 *
 * Not here, and unit-tested instead: "counted once" (recordSignInLinkUse, verifyMagicLinkRecording.test.ts) and the
 * admin one-click (portalLoginUrl.test.ts: it never writes portal_token).
 *
 * Running it: CI's integration tier gives this suite its own database. With no DATABASE_URL it SKIPS and says so.
 * Never point it at production: it creates and truncates the enrollments table.
 */
import type { ModelStatic, Model } from 'sequelize';

jest.setTimeout(180_000);

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;

if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[participantSingleUse.integration] SKIPPED: no DATABASE_URL. It is NOT evidence that sign-in links work once unless it ran.');
}

describeIfDb('sign-in links work once, against real Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let verify: typeof import('../participantService').verifyMagicLink;
  let ensurePortalToken: typeof import('../portalToken').ensurePortalToken;
  let Enrollment: ModelStatic<Model> & { create: (v: Record<string, unknown>) => Promise<Model> };
  const COHORT = '3c000000-0000-4000-8000-000000000001';
  let n = 0;

  const explain = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (err) { throw new Error(`${what} failed: ${(err as Error).message}`); }
  };

  async function createFromModel(model: ModelStatic<Model>): Promise<void> {
    const attrs: Record<string, Record<string, unknown>> = {};
    for (const [key, a] of Object.entries(model.getAttributes())) {
      const def = a as unknown as Record<string, unknown>;
      attrs[String(def.field ?? key)] = {
        type: def.type, allowNull: def.allowNull, primaryKey: def.primaryKey, autoIncrement: def.autoIncrement,
        ...(def.defaultValue !== undefined ? { defaultValue: def.defaultValue } : {}),
      };
    }
    await explain(`creating ${model.getTableName()}`, () => sequelize.getQueryInterface().createTable(model.getTableName() as string, attrs as never));
  }

  /** One active enrollment holding a link that ends `msFromNow` from now. */
  async function withLink(msFromNow: number): Promise<{ id: string; token: string }> {
    n += 1;
    const token = `5e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const row = await Enrollment.create({
      full_name: `Person ${n}`, email: `person${n}@example.test`, company: 'Example Co', cohort_id: COHORT,
      status: 'active', portal_enabled: true, portal_token: token, portal_token_expires_at: new Date(Date.now() + msFromNow),
    });
    return { id: String(row.get('id')), token };
  }
  const tokenOf = async (id: string) => ((await sequelize.query(
    'SELECT portal_token, portal_token_expires_at FROM enrollments WHERE id = :id', { replacements: { id } }))[0] as Array<{ portal_token: string | null; portal_token_expires_at: Date | null }>)[0];

  beforeAll(async () => {
    ({ sequelize } = await import('../../config/database'));
    ({ verifyMagicLink: verify } = await import('../participantService'));
    ({ ensurePortalToken } = await import('../portalToken'));
    Enrollment = (await import('../../models/Enrollment')).default as unknown as typeof Enrollment;
    await createFromModel(Enrollment);
  });

  afterAll(async () => { jest.restoreAllMocks(); await sequelize.close(); });

  beforeEach(async () => {
    await sequelize.query('TRUNCATE enrollments');
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('first use signs in and clears the token; second use is refused', async () => {
    const { id, token } = await withLink(24 * 3600_000);
    const first = await verify(token);
    expect(first?.jwt).toEqual(expect.any(String));
    expect(first?.enrollment.id).toBe(id);
    expect(await tokenOf(id)).toEqual({ portal_token: null, portal_token_expires_at: null });
    expect(await verify(token)).toBeNull();
  });

  it('two simultaneous uses issue exactly one session', async () => {
    const { token } = await withLink(24 * 3600_000);
    const results = await Promise.all(Array.from({ length: 5 }, () => verify(token)));
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it('expiry edge: a card-signup link with 1 second left works; one ended 1 second ago is refused', async () => {
    const live = await withLink(1_000);
    expect(await verify(live.token)).not.toBeNull();
    const ended = await withLink(-1_000);
    expect(await verify(ended.token)).toBeNull();
    // A refused link is left as it was: nothing to spend.
    expect((await tokenOf(ended.id)).portal_token).toBe(ended.token);
  });

  it('a link re-sent after a use is a new token, and it works once too', async () => {
    const { id, token } = await withLink(24 * 3600_000);
    expect(await verify(token)).not.toBeNull();
    const row = await Enrollment.findByPk(id) as unknown as Parameters<typeof ensurePortalToken>[0];
    const resent = await ensurePortalToken(row);
    expect(resent.reused).toBe(false);
    expect(resent.token).not.toBe(token);
    expect(await verify(token)).toBeNull();
    expect(await verify(resent.token)).not.toBeNull();
    expect(await verify(resent.token)).toBeNull();
  });

  it('asking again before using it resends the same unused link (the welcome and a re-ask both work, once)', async () => {
    const { id, token } = await withLink(24 * 3600_000);
    const row = await Enrollment.findByPk(id) as unknown as Parameters<typeof ensurePortalToken>[0];
    const again = await ensurePortalToken(row);
    expect(again).toEqual({ token, reused: true });
    expect(await verify(token)).not.toBeNull();
    expect(await verify(token)).toBeNull();
  });

  it('a 30-day welcome link works once too (its lifetime does not make it reusable)', async () => {
    const { token } = await withLink(30 * 24 * 3600_000);
    expect(await verify(token)).not.toBeNull();
    expect(await verify(token)).toBeNull();
  });

  it('an inactive enrollment never signs in and keeps its token', async () => {
    const { id, token } = await withLink(24 * 3600_000);
    await sequelize.query(`UPDATE enrollments SET status = 'withdrawn' WHERE id = :id`, { replacements: { id } });
    expect(await verify(token)).toBeNull();
    expect((await tokenOf(id)).portal_token).toBe(token);
  });
});
