jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(), where: jest.fn(), fn: jest.fn(), col: jest.fn() } }));
jest.mock('../boardIdentity', () => ({ resolveBoardIdentity: jest.fn() }));

import { ACTIVE_MS, LIVE_MS, __resetPresenceForTests, checkIn, cleanRepo, kindOf, liveCount, roleOf, sqlPresenceStore, statusOf, type PresenceRow } from '../boardPresence';
import { sequelize } from '../../../config/database';

/** SYNAPSE live status (CC-20261201-hn2n): who is live, who can see what, and which repo addresses are sent out. */
const NOW = Date.parse('2026-12-01T15:00:00Z');
const ago = (ms: number) => new Date(NOW - ms);
const row = (email: string, seen: number, active: number | null = null): PresenceRow => ({ email, seen: ago(seen), active: active === null ? null : ago(active) });
const who = (email: string, over = {}) => ({ email, name: email.split('@')[0].toUpperCase(), known: true, isApprover: false, sections: [], govMember: false, govProjects: [], agentDomains: ['d'], ...over });
const store = (rows: PresenceRow[]) => ({ beat: jest.fn(async () => undefined), recent: jest.fn(async () => rows) });
const me = { email: 'bea@x.com', sessionId: 's1', isApprover: false };

beforeEach(() => { __resetPresenceForTests(); (sequelize.query as jest.Mock).mockReset(); });

describe('statusOf', () => {
  it('is active, live or offline, with exact limits', () => {
    expect(statusOf(row('a', LIVE_MS, ACTIVE_MS), NOW)).toBe('active');
    expect(statusOf(row('a', 0, ACTIVE_MS + 1), NOW)).toBe('live');
    expect(statusOf(row('a', 0, null), NOW)).toBe('live');
    expect(statusOf(row('a', LIVE_MS + 1, 0), NOW)).toBe('offline');
  });
});

describe('checkIn', () => {
  const rows = [row('zed@x.com', 0, null), row('bea@x.com', 0, 0), row('amy@x.com', 1000, 1000), row('old@x.com', LIVE_MS + 1)];
  it('checks in first, then shows others who is live: names and roles, no emails and no last-seen times', async () => {
    const s = store(rows), order: string[] = [];
    s.beat.mockImplementation(async () => { order.push('beat'); }); s.recent.mockImplementation(async () => { order.push('recent'); return rows; });
    const out = await checkIn(me, true, s, async (e) => who(e) as any, NOW);
    expect(order).toEqual(['beat', 'recent']); expect(s.beat).toHaveBeenCalledWith('s1', true, null);
    expect(out.live).toBe(3);
    expect(out.people.map((p) => [p.name, p.status, p.me, p.lastSeenAt])).toEqual([['AMY', 'active', false, null], ['BEA', 'active', true, null], ['ZED', 'live', false, null]]);
    expect(JSON.stringify(out)).not.toContain('@');
  });
  it('shows an approver offline people and last-seen times too, still with no emails', async () => {
    const out = await checkIn({ ...me, isApprover: true }, false, store(rows), async (e) => who(e) as any, NOW);
    expect(out.people[3]).toEqual({ name: 'OLD', role: 'Agent builder', kind: 'intern', status: 'offline', me: false, lastSeenAt: ago(LIVE_MS + 1).toISOString() });
    expect(out.live).toBe(3); expect(JSON.stringify(out)).not.toContain('@');
  });
  it('leaves out anyone without access, and looks each person up again after 5 minutes', async () => {
    const resolve = jest.fn(async (e: string) => who(e, { known: e !== 'amy@x.com' }) as any);
    const fresh = () => store([row('amy@x.com', 0)]);
    expect((await checkIn(me, true, fresh(), resolve, NOW)).people).toEqual([]);
    await checkIn(me, true, fresh(), resolve, NOW + 1000); expect(resolve).toHaveBeenCalledTimes(1);
    resolve.mockImplementation(async (e) => who(e) as any);
    expect((await checkIn(me, true, { ...fresh(), recent: async () => [{ email: 'amy@x.com', seen: new Date(NOW + 300_000), active: null }] }, resolve, NOW + 300_000)).people).toHaveLength(1);
  });
  it('passes on a database error, so the route can answer 500', async () => {
    await expect(checkIn(me, true, { ...store([]), beat: async () => { throw new Error('db'); } }, async (e) => who(e) as any, NOW)).rejects.toThrow('db');
  });
});

describe('liveCount', () => {
  it('counts only live people, and reads the database at most once every 15 seconds', async () => {
    const s = store([row('a', 0), row('b', LIVE_MS + 1)]);
    expect(await liveCount(s, NOW)).toBe(1); expect(await liveCount(s, NOW + 15_000)).toBe(1); expect(s.recent).toHaveBeenCalledTimes(1);
    await liveCount(s, NOW + 15_001); expect(s.recent).toHaveBeenCalledTimes(2);
  });
});

describe('SQL', () => {
  it('a signed-out board cannot check in or show as live, and checking in changes only that board', async () => {
    (sequelize.query as jest.Mock).mockResolvedValue([[{ email: 'a@x.com', seen: '2026-12-01T15:00:00Z', active: null }]]);
    await sqlPresenceStore.beat('s1', false);
    const [sql, opts] = (sequelize.query as jest.Mock).mock.calls[0];
    expect(sql).toMatch(/WHERE id = :id AND revoked_at IS NULL/); expect(opts.replacements).toEqual({ id: 's1', active: false, version: null, edition: null });
    expect(await sqlPresenceStore.recent()).toEqual([{ email: 'a@x.com', seen: new Date(NOW), active: null }]);
    expect((sequelize.query as jest.Mock).mock.calls[1][0]).toMatch(/revoked_at IS NULL AND expires_at > NOW\(\)/);
  });
  it('1.73.2: a check-in that says its version stores it; one that does not keeps the old value (COALESCE)', async () => {
    (sequelize.query as jest.Mock).mockReset().mockResolvedValue([[]]);
    await sqlPresenceStore.beat('s1', true, { version: '1.73.2', edition: 'staff' });
    const [sql, opts] = (sequelize.query as jest.Mock).mock.calls[0];
    expect(sql).toMatch(/board_version = COALESCE\(:version, board_version\), board_edition = COALESCE\(:edition, board_edition\)/);
    expect(opts.replacements).toEqual({ id: 's1', active: true, version: '1.73.2', edition: 'staff' });
  });
  it('1.73.2: checkIn passes the board\'s version through to its own session row only', async () => {
    const s = store([]);
    await checkIn(me, false, s, async (e) => who(e) as any, NOW, { version: '1.73.2', edition: 'full' });
    expect(s.beat).toHaveBeenCalledWith('s1', false, { version: '1.73.2', edition: 'full' });
  });
});

describe('roleOf and cleanRepo', () => {
  it('gives each person one role, with Lead first', () => {
    expect([who('a', { isApprover: true }), who('a'), who('a', { agentDomains: [], govMember: true }), who('a', { agentDomains: [] })].map(roleOf)).toEqual(['Lead', 'Agent builder', 'Gov builder', 'Team']);
  });
  // SW5.3 (Ali, 2026-12-07: Work Connect "only shows employees that are logged in or interns").
  it('kindOf: an employee or lead is employee; a gov or agent builder who is not staff is intern; anyone else is other', () => {
    expect([who('a', { staff: true, agentDomains: [] }), who('a', { isApprover: true }), who('a'), who('a', { agentDomains: [], govMember: true }), who('a', { agentDomains: [] }), who('a', { staff: true })].map(kindOf))
      .toEqual(['employee', 'employee', 'intern', 'intern', 'other', 'employee']);
  });
  it('checkIn carries each person\'s kind', async () => {
    const kinds: Record<string, object> = { 'emp@x.com': { staff: true, agentDomains: [] }, 'int@x.com': {}, 'adm@x.com': { agentDomains: [] } };
    const out = await checkIn(me, true, store([row('emp@x.com', 0), row('int@x.com', 0), row('adm@x.com', 0)]), async (e) => who(e, kinds[e]) as any, NOW);
    expect(out.people.map((p) => [p.name, p.kind])).toEqual([['ADM', 'other'], ['EMP', 'employee'], ['INT', 'intern']]);
  });
  it('sends out only plain https GitHub repo addresses', () => {
    for (const ok of ['https://github.com/org/my.repo', 'https://github.com/org/my.repo.git', 'https://github.com/org/my.repo/']) expect(cleanRepo(ok)).toEqual({ name: 'org/my.repo', url: 'https://github.com/org/my.repo.git' });
    for (const bad of [null, '', 'http://github.com/a/b', 'https://tok@github.com/a/b', 'https://github.com.evil.com/a/b', 'https://github.com/a', 'https://github.com/a/..', 'https://github.com/a/b/tree/main', 'git@github.com:a/b.git', 'https://github.com/a/b --x', 'https://github.com/a/b\n']) expect([bad, cleanRepo(bad)]).toEqual([bad, null]);
  });
});
