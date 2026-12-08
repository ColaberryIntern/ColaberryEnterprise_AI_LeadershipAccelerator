/**
 * WC2.2 (CC-20261205-sch1): the office channel send claim against a REAL Postgres. The route tests use an in-memory claim
 * store; this proves the SQL itself: ON CONFLICT DO NOTHING RETURNING claims an id exactly once (also when two claims race),
 * the message id is recorded, and release only frees a claim that never stored a message.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts officeChannels.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[officeChannels.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

describeIfDb('office channel send claims against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let C: typeof import('../officeChannels');
  const A = 'a1111111-1111-4111-8111-111111111111', B = 'b2222222-2222-4222-8222-222222222222', M = 'c3333333-3333-4333-8333-333333333333';

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    C = await import('../officeChannels');
  });
  beforeEach(async () => { await C.sqlClaimStore.get(A); await sequelize.query('DELETE FROM office_channel_posts'); });
  afterAll(async () => { await sequelize.query('DROP TABLE IF EXISTS office_channel_posts'); await sequelize.close(); });

  it('creates its table lazily, and the same id is claimed once', async () => {
    expect(await C.sqlClaimStore.claim(A, 'announcements', 'farhat@colaberry.com')).toBe(true);
    expect(await C.sqlClaimStore.claim(A, 'announcements', 'farhat@colaberry.com')).toBe(false);
    expect(await C.sqlClaimStore.get(A)).toMatchObject({ clientId: A, roomKey: 'announcements', posterEmail: 'farhat@colaberry.com', messageId: null });
    expect((await C.sqlClaimStore.get(A))!.createdAt).toBeInstanceOf(Date);
  });
  it('two claims racing for one id: exactly one wins', async () => {
    const won = await Promise.all([1, 2, 3, 4].map(() => C.sqlClaimStore.claim(B, 'announcements', 'x@colaberry.com')));
    expect(won.filter(Boolean)).toHaveLength(1);
  });
  it('takeOver: only a pending claim older than the cutoff, only once, never one that stored its message', async () => {
    await C.sqlClaimStore.claim(A, 'announcements', 'x@colaberry.com');
    expect(await C.sqlClaimStore.takeOver(A, new Date(Date.now() - 120_000))).toBe(false); // fresh
    await sequelize.query("UPDATE office_channel_posts SET created_at = NOW() - INTERVAL '5 minutes' WHERE client_id = :A", { replacements: { A } });
    const won = await Promise.all([1, 2, 3].map(() => C.sqlClaimStore.takeOver(A, new Date(Date.now() - 120_000))));
    expect(won.filter(Boolean)).toHaveLength(1);
    await C.sqlClaimStore.setMessage(A, M);
    await sequelize.query("UPDATE office_channel_posts SET created_at = NOW() - INTERVAL '5 minutes' WHERE client_id = :A", { replacements: { A } });
    expect(await C.sqlClaimStore.takeOver(A, new Date(Date.now() - 120_000))).toBe(false);
  });
  it('release frees an unfinished claim, but never one that stored its message', async () => {
    await C.sqlClaimStore.claim(A, 'announcements', 'x@colaberry.com');
    await C.sqlClaimStore.release(A);
    expect(await C.sqlClaimStore.get(A)).toBeNull();
    await C.sqlClaimStore.claim(B, 'announcements', 'x@colaberry.com');
    await C.sqlClaimStore.setMessage(B, M);
    await C.sqlClaimStore.release(B);
    expect((await C.sqlClaimStore.get(B))?.messageId).toBe(M);
  });
});
