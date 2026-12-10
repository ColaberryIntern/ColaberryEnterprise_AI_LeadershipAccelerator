/**
 * WC3.1 (CC-20261205-sch1): the office voice presence table against a REAL Postgres. The gateway tests use the in-memory
 * store; this proves the SQL keeps the same rules: a join upserts, a move resets first_seen_at, the same event twice changes
 * nothing, a leave deletes, and a GUILD_CREATE snapshot removes anyone not in it (also an empty snapshot) in one transaction.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts voicePresenceStore.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[voicePresenceStore.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

describeIfDb('office voice presence against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let P: typeof import('../voicePresenceStore');
  const G = '111111111111111111', G2 = '999999999999999999', A = '200000000000000001', B = '200000000000000002';
  const U1 = '300000000000000001', U2 = '300000000000000002';
  const t = (s: number) => new Date(Date.UTC(2026, 11, 8, 15, 0, s));
  const vs = (userId: string, channelId: string | null, o: Partial<import('../voicePresenceStore').VoiceState> = {}) =>
    ({ guildId: G, userId, channelId, displayName: 'Name ' + userId.slice(-1), selfMute: false, serverMute: false, ...o });

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    P = await import('../voicePresenceStore');
  });
  beforeEach(async () => { await P.sqlPresenceStore.occupants(G); await sequelize.query('DELETE FROM office_voice_presence'); });
  afterAll(async () => { await sequelize.query('DROP TABLE IF EXISTS office_voice_presence'); await sequelize.close(); });

  it('join, mute change (time kept), the same event twice (unchanged), move (time reset), leave (row gone)', async () => {
    const S = P.sqlPresenceStore;
    await S.apply(vs(U1, A), t(1));
    await S.apply(vs(U1, A, { selfMute: true }), t(2));
    await S.apply(vs(U1, A, { selfMute: true }), t(2));
    let o = await S.occupants(G);
    expect(o[A].map((x) => [x.userId, x.selfMute, x.firstSeenAt.toISOString()])).toEqual([[U1, true, t(1).toISOString()]]);
    await S.apply(vs(U1, B), t(3));
    o = await S.occupants(G);
    expect(o[A]).toBeUndefined();
    expect(o[B].map((x) => x.firstSeenAt.toISOString())).toEqual([t(3).toISOString()]);
    await S.apply(vs(U1, null), t(4));
    expect(await S.occupants(G)).toEqual({});
  });

  it('a snapshot replaces the guild only: ghosts go, others stay, an empty snapshot clears it; ordered longest first', async () => {
    const S = P.sqlPresenceStore;
    await S.apply(vs(U1, A), t(1));
    await S.apply(vs(U2, A), t(2));
    await S.apply({ ...vs(U1, A), guildId: G2 }, t(1));
    await S.replaceGuild(G, [vs(U2, A), vs(U1, B), vs('300000000000000009', null)], t(5));
    let o = await S.occupants(G);
    expect(o[A].map((x) => [x.userId, x.firstSeenAt.toISOString()])).toEqual([[U2, t(2).toISOString()]]);
    expect(o[B].map((x) => x.userId)).toEqual([U1]);
    await S.replaceGuild(G, [], t(6));
    expect(await S.occupants(G)).toEqual({});
    o = await S.occupants(G2);
    expect(o[A].map((x) => x.userId)).toEqual([U1]);
  });

  it('matches the in-memory store event for event', async () => {
    const mem = P.memoryPresenceStore(), S = P.sqlPresenceStore;
    const steps: Array<(st: import('../voicePresenceStore').PresenceStore) => Promise<void>> = [
      (st) => st.replaceGuild(G, [vs(U1, A), vs(U2, B, { serverMute: true })], t(1)), (st) => st.apply(vs(U1, B), t(2)),
      (st) => st.apply(vs(U2, B, { serverMute: false }), t(3)), (st) => st.apply(vs(U1, B), t(4)), (st) => st.replaceGuild(G, [vs(U1, B)], t(5))];
    for (const step of steps) { await step(mem); await step(S); }
    expect(JSON.stringify(await S.occupants(G))).toBe(JSON.stringify(await mem.occupants(G)));
  });
});
