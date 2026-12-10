jest.mock('../../../config/env', () => require('../../../__tests__/testSupport/configMocks').envModuleMock({ jwtSecret: 'test-secret' }));

import express from 'express';
import request from 'supertest';
import { officeRoutes } from '../../../routes/board/boardOfficeRoutes';
import { SEED, type OfficeRoom } from '../../board/officeRooms';
import type { BoardIdentity } from '../../board/boardIdentity';
import { ADMINISTRATOR, canView, VIEW_CHANNEL } from '../discordPermissions';
import { applySync, categoryOf, guildMirror, looseKey, memoryRoomSyncStore, planSync, syncRooms, type GuildSnapshot } from '../roomSync';

/** WC3.3 (CC-20261205-sch1): the office rooms follow the Discord server. A recorded GUILD_CREATE, no network, no database. */
const G = '111111111111111111', BOT = '222222222222222222', RAM = '222222222222222223';
const STAFF_ROLE = '333333333333333331', INTERN_ROLE = '333333333333333332', BOT_ROLE = '333333333333333333';
const V = String(VIEW_CHANNEL);
const everyoneDeny = { id: G, type: 0, allow: '0', deny: V };
const allow = (id: string, type = 0) => ({ id, type, allow: V, deny: '0' });
const ch = (id: string, type: number, name: string, parent_id: string | null, permission_overwrites: unknown[] = [], position = 0) =>
  ({ id, type, name, parent_id, position, permission_overwrites });

/** As Discord sends it (only the fields the sync reads, plus noise it must ignore). */
const GUILD_CREATE = {
  id: G, name: 'Colaberry Virtual Office', voice_states: [],
  roles: [{ id: G, permissions: String(VIEW_CHANNEL | (1n << 11n)) }, { id: STAFF_ROLE, permissions: '0' }, { id: INTERN_ROLE, permissions: '0' }, { id: BOT_ROLE, permissions: '0' }],
  members: [{ user: { id: BOT, username: 'office-bot' }, roles: [BOT_ROLE] }, { user: { id: RAM, username: 'ram' }, roles: [STAFF_ROLE] }],
  channels: [
    ch('400000000000000001', 4, 'TEAMS', null), ch('400000000000000002', 4, 'Conference Rooms', null), ch('400000000000000003', 4, 'Offices', null),
    ch('400000000000000004', 4, 'Text Channels', null), ch('400000000000000005', 4, 'Random', null),
    ch('500000000000000001', 2, 'Rainmakers', '400000000000000001', [everyoneDeny, allow(STAFF_ROLE), allow(BOT_ROLE)], 0),
    ch('500000000000000002', 2, 'New Pod', '400000000000000001', [], 1),
    ch('500000000000000003', 2, 'Lounge', '400000000000000003', [everyoneDeny, allow(INTERN_ROLE), allow(STAFF_ROLE), allow(BOT_ROLE)], 2),
    ch('500000000000000004', 2, "Ali's Office", '400000000000000003', [everyoneDeny, allow(STAFF_ROLE), allow(BOT_ROLE)], 0),
    ch('500000000000000005', 0, 'announcements', '400000000000000004', [], 0),
    ch('500000000000000006', 0, 'ram-private', '400000000000000004', [everyoneDeny, allow(RAM, 1)], 1),
    ch('500000000000000007', 0, 'secret-ops', '400000000000000004', [everyoneDeny, allow(STAFF_ROLE)], 2),
    ch('500000000000000008', 2, 'Gaming', '400000000000000005'),
    ch('500000000000000009', 2, 'orphan', null),
    { id: 'not-a-snowflake', type: 2, name: 'bad' }, null, 'noise',
  ],
};

const seeded = (): OfficeRoom[] => SEED.map(([key, name, topic, category, audience, hidden], i) =>
  ({ id: i + 1, key, name, topic, category, kind: category === 'channels' ? 'text' : 'voice', sort: i, audience, hidden: !!hidden, channelId: null }));
const snapshot = (d: Record<string, unknown> = GUILD_CREATE, bot: string | null = BOT): GuildSnapshot => {
  const m = guildMirror(G); expect(m.guildCreate(d, bot)).toBe(true); return m.snapshot();
};
const byName = (rows: OfficeRoom[], name: string) => rows.find((r) => r.name === name)!;

describe('discordPermissions.canView (pure, Discord order)', () => {
  const roles = [{ id: G, permissions: V }, { id: STAFF_ROLE, permissions: '0' }];
  it('@everyone deny hides; a role allow brings it back; a member deny beats the role allow', () => {
    expect(canView(G, roles, [everyoneDeny], { userId: null, roleIds: [] })).toBe(false);
    expect(canView(G, roles, [everyoneDeny, allow(STAFF_ROLE)], { userId: null, roleIds: [STAFF_ROLE] })).toBe(true);
    expect(canView(G, roles, [everyoneDeny, allow(STAFF_ROLE), { id: RAM, type: 1, allow: '0', deny: V }], { userId: RAM, roleIds: [STAFF_ROLE] })).toBe(false);
  });
  it('a role deny beats the @everyone allow; ADMINISTRATOR sees everything; malformed bits grant nothing', () => {
    expect(canView(G, roles, [{ id: STAFF_ROLE, type: 0, allow: '0', deny: V }], { userId: null, roleIds: [STAFF_ROLE] })).toBe(false);
    expect(canView(G, [{ id: G, permissions: '0' }, { id: STAFF_ROLE, permissions: String(ADMINISTRATOR) }], [everyoneDeny], { userId: null, roleIds: [STAFF_ROLE] })).toBe(true);
    expect(canView(G, [{ id: G, permissions: 'lots' }], [], { userId: null, roleIds: [] })).toBe(false);
    expect(canView(G, roles, [{ id: STAFF_ROLE, type: 0, allow: '-1', deny: '0' }, everyoneDeny], { userId: null, roleIds: [STAFF_ROLE] })).toBe(false);
  });
});

describe('planSync / syncRooms with a recorded guild', () => {
  it('matches seeded rooms by (category, name), adds new ones, hides the deny list and what the bot cannot see, applies the intern role', async () => {
    const store = memoryRoomSyncStore(seeded());
    const plan = await syncRooms(snapshot(), INTERN_ROLE, store);
    const rows = store.all();
    expect(byName(rows, 'Rainmakers')).toMatchObject({ channelId: '500000000000000001', audience: 'staff', hidden: false });
    expect(byName(rows, 'Lounge')).toMatchObject({ channelId: '500000000000000003', audience: 'everyone', hidden: false }); // intern overwrite
    expect(byName(rows, "Ali's Office")).toMatchObject({ channelId: '500000000000000004', audience: 'staff' });
    expect(byName(rows, 'announcements')).toMatchObject({ channelId: '500000000000000005', audience: 'everyone' });
    expect(byName(rows, 'Ram private')).toMatchObject({ channelId: '500000000000000006', hidden: true }); // "Ram private" = #ram-private
    expect(byName(rows, 'New Pod')).toMatchObject({ key: 'dc-500000000000000002', category: 'teams', kind: 'voice', audience: 'everyone', hidden: false });
    expect(byName(rows, 'secret-ops')).toMatchObject({ category: 'channels', kind: 'text', hidden: true }); // the bot cannot see it
    expect(byName(rows, 'War Room')).toMatchObject({ channelId: null, audience: 'everyone' }); // not in Discord: untouched
    expect(rows.find((r) => r.name === 'Gaming' || r.name === 'orphan')).toBeUndefined();
    expect(plan.skipped).toBe(2);
    expect(rows).toHaveLength(SEED.length + 2);
    expect(rows.find((r) => r.name === 'New Pod')!.sort).toBeGreaterThan(Math.max(...seeded().map((r) => r.sort)));
  });
  it('syncing twice changes nothing (an empty second plan, the same rows)', async () => {
    const store = memoryRoomSyncStore(seeded());
    await syncRooms(snapshot(), INTERN_ROLE, store);
    const after1 = JSON.stringify(store.all());
    const plan2 = await syncRooms(snapshot(), INTERN_ROLE, store);
    expect(plan2).toEqual({ link: [], update: [], add: [], skipped: 2 });
    expect(JSON.stringify(store.all())).toBe(after1);
  });
  it('no intern role saved: audiences stay as seeded (a new room is staff)', async () => {
    const store = memoryRoomSyncStore(seeded());
    await syncRooms(snapshot(), null, store);
    expect(byName(store.all(), 'Lounge').audience).toBe('everyone');
    expect(byName(store.all(), 'Rainmakers').audience).toBe('staff');
    expect(byName(store.all(), 'announcements').audience).toBe('everyone');
    expect(byName(store.all(), 'New Pod').audience).toBe('staff');
  });
  it('the intern role turning a staff room into an intern room (and back) follows the overwrite', async () => {
    const store = memoryRoomSyncStore(seeded());
    const m = guildMirror(G); m.guildCreate(GUILD_CREATE, BOT);
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(m.channelEvent('CHANNEL_UPDATE', { ...ch('500000000000000001', 2, 'Rainmakers', '400000000000000001', [everyoneDeny, allow(STAFF_ROLE), allow(BOT_ROLE), allow(INTERN_ROLE)]), guild_id: G })).toBe(true);
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(byName(store.all(), 'Rainmakers').audience).toBe('everyone');
    m.channelEvent('CHANNEL_UPDATE', { ...ch('500000000000000001', 2, 'Rainmakers', '400000000000000001', [everyoneDeny, allow(STAFF_ROLE), allow(BOT_ROLE)]), guild_id: G });
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(byName(store.all(), 'Rainmakers').audience).toBe('staff');
  });
  it('a channel deleted in Discord leaves its room; a channel created later is added; a rename follows when the name is free', async () => {
    const store = memoryRoomSyncStore(seeded());
    const m = guildMirror(G); m.guildCreate(GUILD_CREATE, BOT);
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(m.channelEvent('CHANNEL_DELETE', { ...ch('500000000000000005', 0, 'announcements', '400000000000000004'), guild_id: G })).toBe(false);
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(byName(store.all(), 'announcements').channelId).toBe('500000000000000005');
    m.channelEvent('CHANNEL_CREATE', { ...ch('500000000000000010', 2, 'Focus Room', '400000000000000003'), guild_id: G });
    m.channelEvent('CHANNEL_UPDATE', { ...ch('500000000000000003', 2, 'Big Lounge', '400000000000000003', [everyoneDeny, allow(INTERN_ROLE), allow(BOT_ROLE)]), guild_id: G });
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(byName(store.all(), 'Focus Room')).toMatchObject({ category: 'offices', channelId: '500000000000000010' });
    expect(store.all().find((r) => r.channelId === '500000000000000003')!.name).toBe('Big Lounge');
    m.channelEvent('CHANNEL_UPDATE', { ...ch('500000000000000003', 2, 'War Room', '400000000000000003', [everyoneDeny, allow(INTERN_ROLE), allow(BOT_ROLE)]), guild_id: G });
    await syncRooms(m.snapshot(), INTERN_ROLE, store);
    expect(store.all().find((r) => r.channelId === '500000000000000003')!.name).toBe('Big Lounge'); // "War Room" is taken in Offices
  });
  it('two Discord rooms with the same name in one category: the first links, the second is skipped (never a duplicate row)', () => {
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels, ch('500000000000000011', 2, 'rainmakers', '400000000000000001', [], 9), ch('500000000000000012', 2, 'Twin', '400000000000000001', [], 10), ch('500000000000000013', 2, 'Twin', '400000000000000001', [], 11)] };
    const plan = planSync(snapshot(d as never), seeded(), INTERN_ROLE);
    expect(plan.link.filter((l) => l.id === 1)).toEqual([{ id: 1, channelId: '500000000000000001' }]);
    expect(plan.add.filter((a) => a.name.toLowerCase() === 'rainmakers')).toEqual([]);
    expect(plan.add.filter((a) => a.name === 'Twin')).toHaveLength(1);
    expect(plan.skipped).toBe(4);
  });
  it('a link never takes a room another channel already holds; kinds must match (a text #lounge is not the Lounge voice room, and its name is taken, so it is skipped)', () => {
    const rooms = seeded().map((r) => (r.name === 'Rainmakers' ? { ...r, channelId: '599999999999999999' } : r));
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels.filter((c) => (c as { name?: string } | null)?.name !== 'Lounge'), ch('500000000000000014', 0, 'lounge', '400000000000000003')] };
    const plan = planSync(snapshot(d as never), rooms, INTERN_ROLE);
    expect(plan.link.find((l) => l.id === 1)).toBeUndefined();
    expect(plan.link.find((l) => l.id === rooms.find((r) => r.name === 'Lounge')!.id)).toBeUndefined();
    expect(plan.add.find((a) => a.channelId === '500000000000000014')).toBeUndefined();
    expect(plan.add.find((a) => a.channelId === '500000000000000001')).toBeUndefined(); // Rainmakers: held by another channel, name taken
    expect(plan.skipped).toBe(4);
  });
  it('without the bot in the snapshot, visibility is not judged (only the deny list hides)', () => {
    const plan = planSync(snapshot(GUILD_CREATE, null), seeded(), INTERN_ROLE);
    expect(plan.add.find((a) => a.name === 'secret-ops')!.hidden).toBe(false);
    expect(plan.update.find((u) => u.name === 'Ram private')).toBeUndefined(); // already hidden, still hidden
    expect(plan.link.some((l) => l.channelId === '500000000000000006')).toBe(true);
  });
  it('categories and names: aliases, case and punctuation', () => {
    expect([categoryOf('TEAMS'), categoryOf('Conference Rooms'), categoryOf('offices'), categoryOf('Text Channels'), categoryOf('Random')]).toEqual(['teams', 'conference', 'offices', 'channels', null]);
    expect(looseKey('Ram private')).toBe(looseKey('ram-private'));
    expect(looseKey("Ali's Office")).toBe(looseKey('alis-office'));
  });
});

describe('guildMirror', () => {
  it('ignores another server and bad shapes; reads the bot roles from the members list', () => {
    const m = guildMirror(G);
    expect(m.guildCreate({ ...GUILD_CREATE, id: '999999999999999999' }, BOT)).toBe(false);
    expect(m.guildCreate({ id: G }, BOT)).toBe(false);
    expect(m.guildCreate(GUILD_CREATE, BOT)).toBe(true);
    expect(m.snapshot().bot).toEqual({ userId: BOT, roleIds: [BOT_ROLE] });
    expect(m.snapshot().channels.map((c) => c.id)).not.toContain('not-a-snowflake');
    expect(m.channelEvent('CHANNEL_CREATE', { ...ch('500000000000000020', 2, 'x', null), guild_id: '999999999999999999' })).toBe(false);
    expect(m.channelEvent('CHANNEL_CREATE', { guild_id: G, id: 'x' })).toBe(false);
  });
});

describe('through GET /api/board/office', () => {
  const base: BoardIdentity = { email: 'x@colaberry.com', name: 'x', known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: [] };
  const app = (who: BoardIdentity, rooms: () => OfficeRoom[]) => {
    const a = express(); a.use(express.json());
    a.use((req, _res, next) => { req.board = { ...who, sessionId: 's1' }; next(); });
    a.use(officeRoutes({ store: { all: async () => rooms(), setChannel: async () => true }, serverId: async () => G }));
    return a;
  };
  it('the deny list and the rooms the bot cannot see stay hidden for everyone; interns get only their rooms', async () => {
    const store = memoryRoomSyncStore(seeded());
    await syncRooms(snapshot(), INTERN_ROLE, store);
    const names = async (who: BoardIdentity) => {
      const r = await request(app(who, store.all)).get('/api/board/office');
      expect(r.status).toBe(200);
      return (r.body.categories as { rooms: { name: string }[] }[]).flatMap((c) => c.rooms.map((x) => x.name));
    };
    for (const who of [{ ...base, staff: true }, { ...base, email: 'ali@colaberry.com', isApprover: true, staff: true }, { ...base, email: 'i@gmail.com', agentDomains: ['sales'] }]) {
      const n = await names(who);
      for (const hidden of ['Ram private', 'moderator-only', 'secret-ops']) expect(n).not.toContain(hidden);
    }
    const intern = await names({ ...base, email: 'i@gmail.com', agentDomains: ['sales'] });
    expect(intern).toEqual(expect.arrayContaining(['New Pod', 'Lounge', 'announcements']));
    expect(intern).not.toContain('Rainmakers');
    const r = await request(app({ ...base, staff: true }, store.all)).get('/api/board/office');
    const rain = (r.body.categories as { rooms: { name: string; join: { app: string } }[] }[]).flatMap((c) => c.rooms).find((x) => x.name === 'Rainmakers')!;
    expect(rain.join.app).toBe(`discord://-/channels/${G}/500000000000000001`);
  });
});

describe('rules pinned by mutation survivors (WC3.3)', () => {
  it('one role denies and another allows: Discord combines role overwrites (deny, then allow), so the member can view', () => {
    const OTHER_ROLE = '333333333333333334';
    expect(canView(G, [{ id: G, permissions: V }], [{ id: STAFF_ROLE, type: 0, allow: '0', deny: V }, allow(OTHER_ROLE)], { userId: null, roleIds: [STAFF_ROLE, OTHER_ROLE] })).toBe(true);
  });
  it('the deny list hides by channel name even when the bot can see the channel', () => {
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels, ch('500000000000000030', 2, 'Secret Lounge', '400000000000000003')] };
    const plan = planSync(snapshot(d as never), seeded(), INTERN_ROLE, ['secret-lounge']);
    expect(plan.add.find((a) => a.channelId === '500000000000000030')).toMatchObject({ hidden: true });
    expect(planSync(snapshot(d as never), seeded(), INTERN_ROLE, []).add.find((a) => a.channelId === '500000000000000030')!.hidden).toBe(false);
  });
  it('a deny-listed room stays hidden by its key after its channel is renamed to something visible', () => {
    const rooms = seeded().map((r) => (r.key === 'ram-private' ? { ...r, channelId: '500000000000000006' } : r));
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels.filter((c) => (c as { id?: string } | null)?.id !== '500000000000000006'),
      ch('500000000000000006', 0, 'ops-chat', '400000000000000004', [allow(BOT_ROLE)])] };
    const plan = planSync(snapshot(d as never), rooms, INTERN_ROLE);
    const u = plan.update.find((x) => x.id === rooms.find((r) => r.key === 'ram-private')!.id);
    expect(u).toMatchObject({ name: 'ops-chat', hidden: true });
  });
  it('a rename onto a name already taken in the category is not planned', () => {
    const rooms = seeded().map((r) => (r.name === 'Lounge' ? { ...r, channelId: '500000000000000003' } : r));
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels.filter((c) => (c as { id?: string } | null)?.id !== '500000000000000003'),
      ch('500000000000000003', 2, 'war-room', '400000000000000003', [everyoneDeny, allow(INTERN_ROLE), allow(BOT_ROLE)])] };
    const u = planSync(snapshot(d as never), rooms, INTERN_ROLE).update.find((x) => x.id === rooms.find((r) => r.name === 'Lounge')!.id);
    expect(u?.name ?? 'Lounge').toBe('Lounge');
  });
  it('CHANNEL_DELETE drops the channel from the picture, so a later sync no longer sees it', () => {
    const m = guildMirror(G); m.guildCreate(GUILD_CREATE, BOT);
    m.channelEvent('CHANNEL_DELETE', { ...ch('500000000000000002', 2, 'New Pod', '400000000000000001'), guild_id: G });
    expect(m.snapshot().channels.map((c) => c.id)).not.toContain('500000000000000002');
    expect(planSync(m.snapshot(), seeded(), INTERN_ROLE).add.find((a) => a.name === 'New Pod')).toBeUndefined();
  });
  it('the bot is found by its user id wherever it is in the members list', () => {
    const m = guildMirror(G);
    m.guildCreate({ ...GUILD_CREATE, members: [...GUILD_CREATE.members].reverse() }, BOT);
    expect(m.snapshot().bot).toEqual({ userId: BOT, roleIds: [BOT_ROLE] });
    m.guildCreate(GUILD_CREATE, '999999999999999990');
    expect(m.snapshot().bot).toBeNull();
  });
  it('the in-memory store keeps the SQL guard: a link never replaces another channel id', async () => {
    const store = memoryRoomSyncStore(seeded().map((r) => (r.id === 1 ? { ...r, channelId: '599999999999999999' } : r)));
    await store.link(1, '500000000000000001');
    expect(store.all()[0].channelId).toBe('599999999999999999');
    await store.link(2, '500000000000000099');
    expect(store.all()[1].channelId).toBe('500000000000000099');
  });
});

describe('privacy is never lost to the rename guard (coordinator hardening on WC3.3)', () => {
  it('the store: a rename onto a taken name is refused, but hidden and audience still land', async () => {
    const store = memoryRoomSyncStore(seeded());
    const lounge = byName(store.all(), 'Lounge');
    await store.update(lounge.id, { name: 'War Room', audience: 'staff', hidden: true });
    expect(store.all().find((r) => r.id === lounge.id)).toMatchObject({ name: 'Lounge', audience: 'staff', hidden: true });
    expect(store.all().filter((r) => r.name === 'War Room')).toHaveLength(1);
  });
  it('a race: the plan renames to a name that is free when planned, another room takes it before apply; the hide still lands', async () => {
    const rooms = seeded().map((r) => (r.name === 'Lounge' ? { ...r, channelId: '500000000000000003' } : r));
    const d = { ...GUILD_CREATE, channels: [...GUILD_CREATE.channels.filter((c) => (c as { id?: string } | null)?.id !== '500000000000000003'),
      ch('500000000000000003', 2, 'Quiet Room', '400000000000000003', [everyoneDeny])] }; // the bot lost access: hide
    const plan = planSync(snapshot(d as never), rooms, INTERN_ROLE);
    const u = plan.update.find((x) => x.id === rooms.find((r) => r.name === 'Lounge')!.id)!;
    expect(u).toMatchObject({ name: 'Quiet Room', hidden: true });
    const store = memoryRoomSyncStore(rooms);
    await store.add({ key: 'racer', name: 'Quiet Room', category: 'offices', kind: 'voice', sort: 99, audience: 'staff', hidden: false, channelId: '599999999999999990' });
    await applySync(plan, store);
    expect(store.all().find((r) => r.id === u.id)).toMatchObject({ name: 'Lounge', hidden: true, audience: 'staff' });
  });
});

describe('a real server with one EMPLOYEES category and descriptive names (2026-12-10)', () => {
  // Names as they appear on the Colaberry server: every room under one category, most with a description in brackets.
  const E = '400000000000000099';
  const names: [string, number, string][] = [
    ['600000000000000001', 2, 'Guardians (HR, Finance & Ops)'],
    ['600000000000000002', 2, 'Rainmakers: (Business Dev, Recruiting)'],
    ['600000000000000003', 2, 'Rainmakers War Room (Room to close deals)'],
    ['600000000000000004', 2, 'Code Commandos (Innovation)'],
    ['600000000000000005', 2, 'ISO 27001- SOC2 Certification (Audit)'],
    ['600000000000000006', 2, 'Conference Room (Plano)'],
    ['600000000000000007', 2, 'War Room (Only All Hands)'],
    ['600000000000000008', 2, "Ali's Office"],
    ['600000000000000009', 0, 'announcements'],
    ['600000000000000010', 0, 'moderator-only'],
    ['600000000000000011', 13, 'Live - Meetings'],
    ['600000000000000012', 2, "Ram's -Private-Channel"],
  ];
  const guild = () => snapshot({ ...GUILD_CREATE, channels: [ch(E, 4, 'EMPLOYEES', null), ...names.map(([id, t, n], i) => ch(id, t, n, E, [], i))] });

  it('links each channel to its seeded room by short name or prefix, adds nothing, keeps the design names', async () => {
    const store = memoryRoomSyncStore(seeded());
    const plan = await syncRooms(guild(), null, store);
    const linked = (name: string) => byName(store.all(), name).channelId;
    expect(linked('Guardians')).toBe('600000000000000001');
    expect(linked('Rainmakers')).toBe('600000000000000002');
    expect(linked('Rainmakers War Room')).toBe('600000000000000003'); // pass 1 wins before the prefix rule could give it to Rainmakers
    expect(linked('Code Commandos')).toBe('600000000000000004');
    expect(linked('ISO 27001 / SOC 2')).toBe('600000000000000005'); // pass 2: prefix
    expect(linked('Conference Room (Plano)')).toBe('600000000000000006');
    expect(linked('War Room')).toBe('600000000000000007');
    expect(linked("Ali's Office")).toBe('600000000000000008');
    expect(linked('announcements')).toBe('600000000000000009');
    expect(plan.add).toEqual([]);
    expect(byName(store.all(), 'Guardians').name).toBe('Guardians');
    // Unmatched channels are skipped, never added: the stage channel and Ram's channel.
    expect(plan.skipped).toBe(2);
    expect(byName(store.all(), 'Ram private')).toMatchObject({ channelId: null, hidden: true });
    expect(byName(store.all(), 'moderator-only')).toMatchObject({ channelId: '600000000000000010', hidden: true });
  });

  it('is idempotent: a second sync plans nothing', async () => {
    const store = memoryRoomSyncStore(seeded());
    await syncRooms(guild(), null, store);
    const again = planSync(guild(), store.all(), null);
    expect(again.link).toEqual([]);
    expect(again.update).toEqual([]);
    expect(again.add).toEqual([]);
  });

  it('a short or unrelated name never links by prefix', () => {
    const plan = planSync(snapshot({ ...GUILD_CREATE, channels: [ch(E, 4, 'EMPLOYEES', null), ch('600000000000000020', 2, 'Lounge Music', E), ch('600000000000000021', 2, 'Random Talk', E)] }), seeded(), null);
    expect(plan.link.map((l) => l.channelId)).toEqual(['600000000000000020']); // "Lounge" is 6 characters: links by prefix
    expect(plan.skipped).toBe(1);
  });

  it('a room name under 6 characters links by its short name only ("rules (read first)" is #rules)', () => {
    const plan = planSync(snapshot({ ...GUILD_CREATE, channels: [ch(E, 4, 'EMPLOYEES', null), ch('600000000000000030', 0, 'rules (read first)', E), ch('600000000000000031', 0, 'rulesbook', E)] }), seeded(), null);
    const rules = seeded().find((r) => r.name === 'rules')!;
    expect(plan.link).toEqual([{ id: rules.id, channelId: '600000000000000030' }]);
    expect(plan.skipped).toBe(1);
  });
});
