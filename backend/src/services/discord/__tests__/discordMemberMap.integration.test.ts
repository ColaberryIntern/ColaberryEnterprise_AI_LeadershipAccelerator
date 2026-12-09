/**
 * WC3.2 (CC-20261205-sch1): the office member map table against a REAL Postgres. The unit tests use the in-memory store;
 * this proves the SQL keeps the same rules: the same mapping twice is one row, a second PUT replaces the email, a clear
 * reports whether a row went, and the email is stored lower case.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts discordMemberMap.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[discordMemberMap.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

describeIfDb('office member map against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let M: typeof import('../memberMap');
  const U1 = '300000000000000001', U2 = '300000000000000002';
  const t = (s: number) => new Date(Date.UTC(2026, 11, 8, 15, 0, s));

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    M = await import('../memberMap');
  });
  beforeEach(async () => { await M.sqlMemberMapStore.overrides(); await sequelize.query('DELETE FROM office_member_map'); });
  afterAll(async () => { await sequelize.query('DROP TABLE IF EXISTS office_member_map'); await sequelize.close(); });

  it('the same mapping twice is one row; a second PUT replaces the email; stored lower case', async () => {
    const S = M.sqlMemberMapStore;
    await S.set(U1, 'Farhat@Colaberry.com', 'ali@colaberry.com', t(1));
    await S.set(U1, 'farhat@colaberry.com', 'ali@colaberry.com', t(1));
    const [[{ n }]] = (await sequelize.query('SELECT count(*)::int AS n FROM office_member_map')) as [Array<{ n: number }>, unknown];
    expect(n).toBe(1);
    expect(await S.overrides()).toEqual(new Map([[U1, 'farhat@colaberry.com']]));
    await S.set(U1, 'ali@colaberry.com', 'ali@colaberry.com', t(2));
    await S.set(U2, 'farhat@colaberry.com', 'ali@colaberry.com', t(3));
    expect(await S.overrides()).toEqual(new Map([[U1, 'ali@colaberry.com'], [U2, 'farhat@colaberry.com']]));
  });

  it('clear reports whether a row went; clearing twice is safe', async () => {
    const S = M.sqlMemberMapStore;
    await S.set(U1, 'ali@colaberry.com', 'ali@colaberry.com', t(1));
    expect(await S.clear(U1)).toBe(true);
    expect(await S.clear(U1)).toBe(false);
    expect((await S.overrides()).size).toBe(0);
  });
});
