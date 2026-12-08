/**
 * AB4.2 (CC-20261205-sch1): ONE Basecamp group per approved capability, against a fake Basecamp behind the real client's
 * functions (bcGet, bcGetAll, bcPost mocked; no network). Covers: created once on a double approve; an existing group of the
 * same name reused with no POST; a 429 that outlasts the client's retries stores nothing and the next try succeeds; a request
 * filed against the capability opens its ticket in that capability's group; the group page comes back as the link.
 */
const bc = { groups: [] as Array<{ id: number; name: string; app_url: string }>, posts: [] as string[], failNextGroupPost: 0, nextId: 900 };
jest.mock('../../ops/basecampClient', () => ({
  bcGet: jest.fn(async (path: string) => (path.startsWith('/projects/') ? { dock: [{ name: 'todoset', id: 1 }] } : {})),
  bcGetAll: jest.fn(async (path: string) => {
    if (path.endsWith('/todolists.json')) return [{ id: 10, name: 'Intern Requests' }];
    if (path.endsWith('/groups.json')) return [{ id: 11, name: 'Tools' }, { id: 12, name: 'Change Requests' }, ...bc.groups];
    return [];
  }),
  bcPost: jest.fn(async (path: string, body: { name?: string }) => {
    bc.posts.push(path);
    if (path.endsWith('/groups.json')) {
      if (bc.failNextGroupPost > 0) { bc.failNextGroupPost--; throw Object.assign(new Error('Basecamp 429 Too Many Requests'), { name: 'BcRateLimitError', status: 429 }); }
      const g = { id: ++bc.nextId, name: body.name!, app_url: `https://3.basecamp.com/3945211/buckets/24865175/todolists/${bc.nextId}` };
      bc.groups.push(g); return g;
    }
    if (path.endsWith('/todos.json')) return { id: 555, app_url: 'https://3.basecamp.com/3945211/buckets/24865175/todos/555' };
    return {};
  }),
  bcPut: jest.fn(async () => null),
}));
// The production store (agent_capability_bc_groups) as a map behind the same SQL, for the request-ticket path.
const table = new Map<string, { id: string; url: string | null }>();
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn(async (sql: string, o: { replacements: Record<string, any> }) => {
  const r = o.replacements, k = `${r.domainKey}|${r.capabilityKey}`;
  if (sql.includes('INSERT INTO agent_capability_bc_groups')) { if (!table.has(k)) table.set(k, { id: String(r.groupId), url: r.url }); return []; }
  if (sql.includes('FROM agent_capability_bc_groups')) return table.has(k) ? [table.get(k)] : [];
  return [];
}) } }));
jest.mock('../capabilityRequests', () => ({ linkFor: jest.fn(async (id: string) => (id === 'req-1' ? { requestId: id, domainKey: 'marketing', capabilityKey: 'marketing.funnel' } : null)) }));
jest.mock('../../agentDomain/capabilityProposalStore', () => ({ sqlProposalStore: { list: jest.fn(async () => [{ capabilityKey: 'marketing.funnel', title: 'Funnel analysis' }]) } }));

import { bcPost } from '../../ops/basecampClient';
import { findOrCreateGroup } from '../../ops/internRequestTickets';
import { ensureCapabilityGroup, groupName, groupOnApproval, type CapabilityGroup, type GroupDeps } from '../capabilityBasecamp';
import { defaultDeps } from '../requestTicket';

const P = { domainKey: 'marketing', capabilityKey: 'marketing.funnel', title: 'Funnel analysis' };
const NAME = 'Capability: Funnel analysis [marketing.funnel]';
const groupPosts = (): number => bc.posts.filter((p) => p.endsWith('/groups.json')).length;

/** The stored-group table in memory; Basecamp is the real findOrCreateGroup over the mocked client. */
function memDeps(): GroupDeps {
  const m = new Map<string, CapabilityGroup>();
  return {
    stored: async (d, c) => m.get(`${d}|${c}`) ?? null,
    findOrCreate: (name) => findOrCreateGroup(name),
    save: async (d, c, g) => { if (!m.has(`${d}|${c}`)) m.set(`${d}|${c}`, g); return m.get(`${d}|${c}`)!; },
  };
}

let log: jest.SpyInstance, warn: jest.SpyInstance;
beforeEach(() => {
  bc.groups = []; bc.posts = []; bc.failNextGroupPost = 0; bc.nextId = 900; table.clear(); (bcPost as jest.Mock).mockClear();
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { log.mockRestore(); warn.mockRestore(); });

describe('ONE Basecamp group per capability', () => {
  it('approving twice creates the group once, and returns its page as the link back', async () => {
    const d = memDeps();
    const a = await groupOnApproval(P, d), b = await groupOnApproval(P, d);
    expect(a).toEqual({ id: 901, url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/901' });
    expect(b).toEqual(a);
    expect(groupPosts()).toBe(1);
    expect(bc.groups.map((g) => g.name)).toEqual([NAME]);
  });
  it('two approvals at the same moment share one call', async () => {
    const d = memDeps();
    const [a, b] = await Promise.all([ensureCapabilityGroup('marketing', 'marketing.funnel', 'Funnel analysis', d), ensureCapabilityGroup('marketing', 'marketing.funnel', 'Funnel analysis', d)]);
    expect(a.id).toBe(b.id);
    expect(groupPosts()).toBe(1);
  });
  it('a group of the same name already in Basecamp is reused with no POST', async () => {
    bc.groups.push({ id: 333, name: NAME, app_url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/333' });
    expect(await groupOnApproval(P, memDeps())).toEqual({ id: 333, url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/333' });
    expect(groupPosts()).toBe(0);
  });
  it('a 429 that outlasts the client\'s retries stores nothing (logged with its class); the next try succeeds', async () => {
    const d = memDeps();
    bc.failNextGroupPost = 1;
    expect(await groupOnApproval(P, d)).toBeNull();
    expect(await d.stored('marketing', 'marketing.funnel')).toBeNull();
    const line = warn.mock.calls.map((c) => String(c[0])).find((s) => s.includes('capability_bc_group_failed'))!;
    expect(JSON.parse(line)).toMatchObject({ outcome: 'failure', error_class: 'BcRateLimitError', context: { capabilityKey: 'marketing.funnel' } });
    expect((await groupOnApproval(P, d))!.id).toBe(901);
    expect(bc.groups).toHaveLength(1);
  });
  it('a request filed against the capability opens its ticket in that capability\'s group', async () => {
    const deps = await defaultDeps('req-1');
    await deps.open('tool', { title: 'Need GA4 read access', description: 'x' });
    const todo = bc.posts.find((p) => p.endsWith('/todos.json'))!;
    expect(todo).toBe('/buckets/24865175/todolists/901/todos.json');
    expect(table.get('marketing|marketing.funnel')).toEqual({ id: '901', url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/901' });
    // A second request on it reuses the stored group: no new group.
    await (await defaultDeps('req-1')).open('tool', { title: 'Another', description: 'y' });
    expect(groupPosts()).toBe(1);
  });
  it('a request with no capability falls back to the Tools group', async () => {
    await (await defaultDeps('req-unlinked')).open('tool', { title: 'Loose', description: 'z' });
    expect(bc.posts.find((p) => p.endsWith('/todos.json'))).toBe('/buckets/24865175/todolists/11/todos.json');
  });
  it('the group name is one line and keeps two same-titled capabilities apart', () => {
    expect(groupName('A\n  title', 'm.a')).toBe('Capability: A title [m.a]');
    expect(groupName('Same', 'm.one')).not.toBe(groupName('Same', 'm.two'));
  });
});
