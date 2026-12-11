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

  const age = (id: string, secs: number) => sequelize.query(`UPDATE office_channel_posts SET created_at = NOW() - make_interval(secs => ${secs}) WHERE client_id = :id`, { replacements: { id } });

  it('creates its table lazily; the same id is claimed once, with a token', async () => {
    const t = await C.sqlClaimStore.claim(A, 'announcements', 'farhat@colaberry.com');
    expect(t).toMatch(/^[0-9a-f-]{36}$/);
    expect(await C.sqlClaimStore.claim(A, 'announcements', 'farhat@colaberry.com')).toBeNull();
    expect(await C.sqlClaimStore.get(A)).toEqual({ clientId: A, roomKey: 'announcements', posterEmail: 'farhat@colaberry.com', messageId: null });
  });
  it('two claims racing for one id: exactly one wins', async () => {
    const won = await Promise.all([1, 2, 3, 4].map(() => C.sqlClaimStore.claim(B, 'announcements', 'x@colaberry.com')));
    expect(won.filter(Boolean)).toHaveLength(1);
  });
  it('takeOver goes by the DATABASE clock: not at 110 s, yes at 130 s, once among racers, never after a message is stored', async () => {
    await C.sqlClaimStore.claim(A, 'announcements', 'x@colaberry.com');
    expect(await C.sqlClaimStore.takeOver(A)).toBeNull();
    await age(A, 110); expect(await C.sqlClaimStore.takeOver(A)).toBeNull();
    await age(A, 130);
    const won = await Promise.all([1, 2, 3].map(() => C.sqlClaimStore.takeOver(A)));
    expect(won.filter(Boolean)).toHaveLength(1);
    await C.sqlClaimStore.setMessage(A, won.find(Boolean)!, M);
    await age(A, 300); expect(await C.sqlClaimStore.takeOver(A)).toBeNull();
  });
  it('release and setMessage act only for the token that owns the claim (a slow old sender cannot touch the claim of the taker)', async () => {
    const old = (await C.sqlClaimStore.claim(A, 'announcements', 'x@colaberry.com'))!;
    await age(A, 130); const taker = (await C.sqlClaimStore.takeOver(A))!;
    await C.sqlClaimStore.release(A, old); expect(await C.sqlClaimStore.get(A)).not.toBeNull();
    await C.sqlClaimStore.setMessage(A, old, M); expect((await C.sqlClaimStore.get(A))!.messageId).toBeNull();
    await C.sqlClaimStore.release(A, taker); expect(await C.sqlClaimStore.get(A)).toBeNull();
    const t = (await C.sqlClaimStore.claim(B, 'announcements', 'x@colaberry.com'))!;
    await C.sqlClaimStore.setMessage(B, t, M); await C.sqlClaimStore.release(B, t);
    expect((await C.sqlClaimStore.get(B))!.messageId).toBe(M);
  });
});
