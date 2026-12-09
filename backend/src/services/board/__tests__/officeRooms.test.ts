const mockQuery = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));

import { canSeeRoom, joinLink, LIVE_NOTE, LIVE_WINDOW_MS, liveState, officeAudienceOf, officeFor, SEED, sqlOfficeRoomStore, type LiveInputs, type OfficeRoom, type OfficeRoomStore } from '../officeRooms';

/** WC1.1: the office rooms service (rule, Join link, seed idempotency). The routes are tested in boardOfficeRoutes.test.ts. */
const G = '123456789012345678', C = '223456789012345678';
let n = 0;
const room = (o: Partial<OfficeRoom>): OfficeRoom => ({ id: ++n, key: `k${n}`, name: `Room ${n}`, topic: null, category: 'teams', kind: 'voice', sort: n, audience: 'staff', hidden: false, channelId: null, ...o });
const ROOMS: OfficeRoom[] = [
  room({ name: 'Rainmakers', category: 'teams', audience: 'staff' }),
  room({ name: 'Conference Room (Boston)', category: 'conference', audience: 'everyone', channelId: C }),
  room({ name: 'Lounge', category: 'offices', audience: 'everyone' }),
  room({ name: 'announcements', category: 'channels', kind: 'text', audience: 'everyone' }),
  room({ name: 'Ram private', category: 'channels', kind: 'text', audience: 'staff', hidden: true }),
  room({ name: 'moderator-only', category: 'channels', kind: 'text', audience: 'everyone', hidden: true }),
];
const store = (rooms = ROOMS): OfficeRoomStore => ({ all: async () => rooms, setChannel: async () => true });
const names = (v: Awaited<ReturnType<typeof officeFor>>) => v.categories.flatMap((c) => c.rooms.map((r) => r.name));

describe('officeAudienceOf', () => {
  it('staff and approvers are staff; a known non-staff person is an intern; a student-only or unknown sign-in is nobody', () => {
    expect(officeAudienceOf({ staff: true, isApprover: false, known: true })).toBe('staff');
    expect(officeAudienceOf({ staff: false, isApprover: true, known: true })).toBe('staff');
    expect(officeAudienceOf({ staff: false, isApprover: false, known: true })).toBe('intern');
    expect(officeAudienceOf({ staff: undefined, isApprover: false, known: false })).toBeNull();
  });
});

describe('officeFor', () => {
  it('hidden rooms never leave the service, for staff or interns (by name and by count)', async () => {
    for (const viewer of ['staff', 'intern'] as const) {
      const v = await officeFor(viewer, { store: store(), serverId: async () => G });
      expect(names(v)).not.toContain('Ram private'); expect(names(v)).not.toContain('moderator-only');
      expect(JSON.stringify(v)).not.toMatch(/Ram private|moderator-only/);
    }
    expect(names(await officeFor('staff', { store: store(), serverId: async () => null }))).toHaveLength(4);
  });
  it('an intern gets only everyone rooms; staff get staff rooms too; categories keep the design order and drop empties', async () => {
    const intern = await officeFor('intern', { store: store(), serverId: async () => null });
    expect(names(intern)).toEqual(['Conference Room (Boston)', 'Lounge', 'announcements']);
    expect(intern.categories.map((c) => c.key)).toEqual(['conference', 'offices', 'channels']);
    const staff = await officeFor('staff', { store: store(), serverId: async () => null });
    expect(staff.categories.map((c) => c.label)).toEqual(['Teams', 'Conference rooms', 'Offices', 'Channels']);
    expect(staff.live).toBe(false); expect(staff.note).toMatch(/Live view paused/);
  });
  it('the server header says joined only once a server id is saved; a room with a channel id joins that exact room', async () => {
    const v = await officeFor('staff', { store: store(), serverId: async () => G });
    expect(v.server).toEqual({ name: 'Colaberry Virtual Office', joined: true });
    const boston = v.categories.flatMap((c) => c.rooms).find((r) => r.name.includes('Boston'))!;
    expect(boston.join).toEqual({ app: `discord://-/channels/${G}/${C}`, web: `https://discord.com/channels/${G}/${C}` });
  });
});

describe('canSeeRoom / joinLink', () => {
  it('rule table', () => {
    expect(canSeeRoom('intern', { audience: 'staff', hidden: false })).toBe(false);
    expect(canSeeRoom('staff', { audience: 'everyone', hidden: true })).toBe(false);
  });
  it('Join link with and without server and channel ids; a malformed id is ignored, never interpolated', () => {
    expect(joinLink(null, null)).toEqual({ app: 'discord://', web: 'https://discord.com/app' });
    expect(joinLink(C, null)).toEqual({ app: 'discord://', web: 'https://discord.com/app' });
    expect(joinLink(null, G)).toEqual({ app: `discord://-/channels/${G}`, web: `https://discord.com/channels/${G}` });
    expect(joinLink('1/../../evil', G).web).toBe(`https://discord.com/channels/${G}`);
    expect(joinLink(C, 'javascript:alert(1)').web).toBe('https://discord.com/app');
  });
});

describe('the seed', () => {
  beforeEach(() => mockQuery.mockReset());
  it('has unique keys and unique (category, name), includes the two hidden channels, and matches the design rooms', () => {
    expect(new Set(SEED.map((s) => s[0])).size).toBe(SEED.length);
    expect(new Set(SEED.map((s) => `${s[3]}|${s[1]}`)).size).toBe(SEED.length);
    expect(SEED.filter((s) => s[5]).map((s) => s[1])).toEqual(['Ram private', 'moderator-only']);
    expect(SEED.filter((s) => s[3] === 'teams')).toHaveLength(10);
    expect(SEED.filter((s) => s[3] === 'conference')).toHaveLength(7);
  });
  it('is an INSERT ... ON CONFLICT DO NOTHING run once per process; reading twice seeds once and runs two SELECTs', async () => {
    mockQuery.mockImplementation(async (sql: string) => (/^SELECT/.test(sql) ? [] : [[], 0]));
    await sqlOfficeRoomStore.all(); await sqlOfficeRoomStore.all();
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.filter((s) => s.includes('CREATE TABLE IF NOT EXISTS office_rooms'))).toHaveLength(1);
    const inserts = sqls.filter((s) => s.includes('INSERT INTO office_rooms'));
    expect(inserts).toHaveLength(SEED.length);
    expect(inserts.every((s) => s.includes('ON CONFLICT (category, name) DO NOTHING'))).toBe(true);
    expect(sqls.filter((s) => s.startsWith('SELECT'))).toHaveLength(2);
    // values are bound, never interpolated
    expect(inserts.every((s) => !s.includes('Rainmakers'))).toBe(true);
  });
});

describe('liveState (WC3.5, pure)', () => {
  const NOW = Date.UTC(2026, 11, 8, 18, 0, 0);
  const at = (secondsAgo: number): LiveInputs => ({ configured: true, breakerOpen: false, lastEventAt: NOW - secondsAgo * 1000 });
  it('the 90 s boundary: 89 s and 90 s are live, 91 s is paused', () => {
    expect(LIVE_WINDOW_MS).toBe(90_000);
    expect(liveState(at(89), NOW)).toBe(true);
    expect(liveState(at(90), NOW)).toBe(true);
    expect(liveState(at(91), NOW)).toBe(false);
    expect(liveState({ ...at(90), lastEventAt: NOW - 90_001 }, NOW)).toBe(false);
  });
  it('breaker open → paused; not configured (dormant) → paused, however fresh the last event', () => {
    expect(liveState({ ...at(1), breakerOpen: true }, NOW)).toBe(false);
    expect(liveState({ ...at(1), configured: false }, NOW)).toBe(false);
  });
  it('no event yet, a NaN time, or an event "from the future" (a clock that ran backwards) → paused', () => {
    expect(liveState({ ...at(0), lastEventAt: null }, NOW)).toBe(false);
    expect(liveState({ ...at(0), lastEventAt: Number.NaN }, NOW)).toBe(false);
    expect(liveState(at(-5), NOW)).toBe(false);
    expect(liveState(at(0), NOW)).toBe(true);
  });
});

describe('officeFor and the live view (WC3.5)', () => {
  const NOW = Date.UTC(2026, 11, 8, 18, 0, 0);
  it('live → live:true and no paused note; stale or dormant → live:false with the paused note; recovers on the next poll', async () => {
    let inputs: LiveInputs = { configured: true, breakerOpen: false, lastEventAt: NOW - 5_000 };
    const deps = { store: store(), serverId: async () => G, live: () => inputs, now: () => NOW };
    expect(await officeFor('staff', deps)).toMatchObject({ live: true, note: '' });
    inputs = { ...inputs, lastEventAt: NOW - 91_000 };
    expect(await officeFor('staff', deps)).toMatchObject({ live: false, note: LIVE_NOTE });
    inputs = { ...inputs, lastEventAt: NOW - 1_000 }; // the next event landed
    expect(await officeFor('staff', deps)).toMatchObject({ live: true, note: '' });
    expect(await officeFor('staff', { store: store(), serverId: async () => G })).toMatchObject({ live: false, note: LIVE_NOTE }); // no live source = dormant
  });
  it('live or not, the rooms are the same and hidden rooms are never sent (no occupants exist before WC3.4)', async () => {
    const live = await officeFor('intern', { store: store(), serverId: async () => G, live: () => ({ configured: true, breakerOpen: false, lastEventAt: NOW }), now: () => NOW });
    const paused = await officeFor('intern', { store: store(), serverId: async () => G });
    expect(live.categories).toEqual(paused.categories);
    expect(JSON.stringify(live)).not.toContain('Ram private');
    expect(JSON.stringify(live)).not.toContain('occupants');
  });
});
