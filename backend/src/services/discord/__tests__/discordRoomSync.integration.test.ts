/**
 * WC3.3 (CC-20261205-sch1): the room sync against a REAL Postgres. The unit tests use the in-memory store; this proves the
 * SQL keeps the same rules: seeded rooms link by (category, name), a new room is inserted, the deny list stays hidden,
 * syncing twice changes nothing, a link never overwrites another channel id, and a rename never collides.
 *
 *   DATABASE_URL=postgres://... npx jest -c jest.config.ts discordRoomSync.integration
 * Without DATABASE_URL it SKIPS, loudly. Never point it at production.
 */
export {};

const HAS_DB = Boolean(process.env.DATABASE_URL);
const describeIfDb = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  // eslint-disable-next-line no-console
  console.warn('[discordRoomSync.integration] SKIPPED: no DATABASE_URL. See the header.');
}
jest.setTimeout(60_000);

describeIfDb('office room sync against Postgres', () => {
  let sequelize: import('sequelize').Sequelize;
  let S: typeof import('../roomSync');
  const G = '111111111111111111', BOT = '222222222222222222', BOT_ROLE = '333333333333333333', INTERN = '333333333333333332';
  const V = String(1n << 10n);
  const ch = (id: string, type: number, name: string, parent: string | null, ow: unknown[] = []) => ({ id, type, name, parent_id: parent, position: 0, permission_overwrites: ow });
  const guild = (channels: unknown[]) => {
    const m = S.guildMirror(G);
    m.guildCreate({ id: G, roles: [{ id: G, permissions: V }, { id: BOT_ROLE, permissions: '0' }], members: [{ user: { id: BOT }, roles: [BOT_ROLE] }],
      channels: [ch('400000000000000001', 4, 'Teams', null), ch('400000000000000004', 4, 'Channels', null), ...channels] }, BOT);
    return m.snapshot();
  };
  const CHANNELS = [
    ch('500000000000000001', 2, 'Rainmakers', '400000000000000001', [{ id: G, type: 0, allow: '0', deny: V }, { id: BOT_ROLE, type: 0, allow: V, deny: '0' }]),
    ch('500000000000000002', 2, 'New Pod', '400000000000000001'),
    ch('500000000000000006', 0, 'ram-private', '400000000000000004'),
  ];
  const rows = async () => (await sequelize.query('SELECT key, name, category, audience, hidden, channel_id FROM office_rooms ORDER BY id'))[0] as Array<Record<string, unknown>>;

  beforeAll(async () => {
    ({ sequelize } = await import('../../../config/database'));
    await sequelize.query('DROP TABLE IF EXISTS office_rooms'); // fresh: the first use below creates and seeds it
    S = await import('../roomSync');
  });
  afterAll(async () => { await sequelize.query('DROP TABLE IF EXISTS office_rooms'); await sequelize.close(); });

  it('links, adds, hides the deny list; syncing twice changes nothing', async () => {
    await S.syncRooms(guild(CHANNELS), INTERN);
    const after1 = await rows();
    expect(after1.find((r) => r.name === 'Rainmakers')).toMatchObject({ channel_id: '500000000000000001', audience: 'staff', hidden: false });
    expect(after1.find((r) => r.name === 'New Pod')).toMatchObject({ key: 'dc-500000000000000002', category: 'teams', audience: 'everyone', hidden: false });
    expect(after1.find((r) => r.name === 'Ram private')).toMatchObject({ channel_id: '500000000000000006', hidden: true });
    const plan2 = await S.syncRooms(guild(CHANNELS), INTERN);
    expect(plan2.link.length + plan2.update.length + plan2.add.length).toBe(0);
    expect(await rows()).toEqual(after1);
  });

  // Runs after the test above, on the table it synced (the order is part of the test: a second file-level sync stays a no-op).
  it('the SQL guards: a link never overwrites another channel id; an add that collides does nothing; a rename onto a taken name is refused BUT its hide and audience still land', async () => {
    await S.syncRooms(guild(CHANNELS), INTERN);
    const [[rain]] = (await sequelize.query("SELECT id FROM office_rooms WHERE name = 'Rainmakers'")) as [Array<{ id: number }>, unknown];
    await S.sqlRoomSyncStore.link(rain.id, '599999999999999999');
    await S.sqlRoomSyncStore.add({ key: 'dc-x', name: 'Rainmakers', category: 'teams', kind: 'voice', sort: 99, audience: 'staff', hidden: false, channelId: '599999999999999998' });
    await S.sqlRoomSyncStore.add({ key: 'dc-500000000000000002', name: 'Other', category: 'teams', kind: 'voice', sort: 99, audience: 'staff', hidden: false, channelId: '599999999999999997' });
    await S.sqlRoomSyncStore.update(rain.id, { name: 'New Pod', audience: 'everyone', hidden: true });
    const r = await rows();
    expect(r.find((x) => x.name === 'Rainmakers')).toMatchObject({ channel_id: '500000000000000001', audience: 'everyone', hidden: true }); // privacy is never lost to the rename guard
    expect(r.filter((x) => x.name === 'Rainmakers')).toHaveLength(1);
    expect(r.find((x) => x.name === 'Other')).toBeUndefined();
  });

  // Coordinator hardening: privacy is never lost to the rename guard.
  it('a rename that collides leaves the name, and the hide lands; a free rename and an un-hide both land', async () => {
    const [[lounge]] = (await sequelize.query("SELECT id FROM office_rooms WHERE name = 'Lounge'")) as [Array<{ id: number }>, unknown];
    await S.sqlRoomSyncStore.update(lounge.id, { name: 'War Room', audience: 'staff', hidden: true });
    let [[row]] = (await sequelize.query('SELECT name, audience, hidden FROM office_rooms WHERE id = :id', { replacements: { id: lounge.id } })) as [Array<Record<string, unknown>>, unknown];
    expect(row).toEqual({ name: 'Lounge', audience: 'staff', hidden: true });
    await S.sqlRoomSyncStore.update(lounge.id, { name: 'Quiet Lounge', audience: 'everyone', hidden: false });
    [[row]] = (await sequelize.query('SELECT name, audience, hidden FROM office_rooms WHERE id = :id', { replacements: { id: lounge.id } })) as [Array<Record<string, unknown>>, unknown];
    expect(row).toEqual({ name: 'Quiet Lounge', audience: 'everyone', hidden: false });
  });
});
