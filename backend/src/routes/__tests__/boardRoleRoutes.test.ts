/** AB1.1-AB2.1 (CC-20261205-sch1): the role tab and Online now routes' gates, idempotency and refusals, with the store mocked. */
const rows = new Map<string, any>();
const decisions: any[] = [];
let seq = 0;
const mockStore = {
  list: jest.fn(async (domains: string[] | 'all') => [...rows.values()].filter((r) => domains === 'all' || domains.includes(r.domainKey))),
  get: jest.fn(async (id: string) => rows.get(id) ?? null),
  create: jest.fn(async (p: any) => {
    const old = [...rows.values()].find((r) => r.domainKey === p.domainKey && r.capabilityKey === p.capabilityKey);
    if (old) return { row: old, created: false };
    const id = `00000000-0000-4000-8000-00000000000${++seq}`;
    const row = { id, ...p, score: null, scoreOverride: null, pausedNote: null, handoverNote: null, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z' };
    rows.set(id, row); return { row, created: true };
  }),
  move: jest.fn(async (id: string, from: string, to: string, d: any) => {
    const r = rows.get(id); if (!r || r.status !== from) return { row: null, changed: false };
    r.status = to; decisions.push({ id, ...d }); return { row: r, changed: true };
  }),
  edit: jest.fn(), setScore: jest.fn(async (id: string, col: string, v: unknown) => { const r = rows.get(id); r[col === 'score' ? 'score' : 'scoreOverride'] = v; return r; }),
  decisions: jest.fn(async () => new Map()),
};
jest.mock('../../services/agentDomain/capabilityProposalStore', () => ({ sqlProposalStore: mockStore }));
// A real Sequelize object (models import it at load) that never connects: query is replaced with the two reads roleService makes.
jest.mock('../../config/database', () => {
  const { Sequelize } = jest.requireActual('sequelize');
  const sequelize = new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false });
  sequelize.query = jest.fn(async (sql: string) => (sql.includes('agent_domain_projects')
    ? [{ domainKey: 'marketing', builder: 'Sarbjit Kaur' }, { domainKey: 'sales', builder: 'Victoria' }] : [{ role: 'marketing', n: 2 }]));
  return { sequelize };
});
// OWN2b: extra matrix records for the catalog status test (the mock factory may read `mock`-prefixed variables).
let mockExtraCaps: Array<Record<string, string>> = [];
jest.mock('../../services/agentDomain/capabilityRecord', () => ({ loadDomainMatrix: (d: string) => {
  if (d !== 'marketing') throw new Error('none');
  return { capabilities: [{ capability_id: 'marketing.funnel', name: 'Funnel analysis', business_outcome: 'Know which step leaks.' }, ...mockExtraCaps] };
} }));
const mockChat = jest.fn();
jest.mock('../../services/agentDomain/capabilityScore', () => ({ ...jest.requireActual('../../services/agentDomain/capabilityScore'), openAiChat: (...a: unknown[]) => mockChat(...a) }));
const mockGroup = jest.fn(async () => ({ id: 901, url: 'https://3.basecamp.com/3945211/buckets/24865175/todolists/901' }));
jest.mock('../../services/board/capabilityBasecamp', () => ({ groupOnApproval: (...a: unknown[]) => mockGroup(...(a as [])) }));
const mockOnline = jest.fn();
jest.mock('../../services/board/boardOnline', () => ({ ...jest.requireActual('../../services/board/boardOnline'), onlineFor: (...a: unknown[]) => mockOnline(...a),
  myEnrollment: async () => ({ id: 'enr-me', cohortId: null }) }));
const mockDm = { listConversations: jest.fn(), listDmMessages: jest.fn(), sendDmMessage: jest.fn(), markDmRead: jest.fn() };
jest.mock('../../services/communityRooms/dmService', () => ({
  listConversations: (...a: unknown[]) => mockDm.listConversations(...a), listDmMessages: (...a: unknown[]) => mockDm.listDmMessages(...a),
  sendDmMessage: (...a: unknown[]) => mockDm.sendDmMessage(...a), markDmRead: (...a: unknown[]) => mockDm.markDmRead(...a) }));

import express from 'express';
import request from 'supertest';
import roleRoutes from '../board/boardRoleRoutes';
import onlineRoutes from '../board/boardOnlineRoutes';
import { QUESTIONS } from '../../services/agentDomain/capabilityScore';

let who: any;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { (req as any).board = who; next(); });
app.use(roleRoutes);
app.use(onlineRoutes);

const base = { name: 'x', known: true, sections: [], govMember: false, govProjects: [], isApprover: false, mgmtRole: null, agentDomains: [] as string[], sessionId: 's' };
const INTERN = { ...base, email: 'sarbjit@x.com', agentDomains: ['marketing'] };
const MGR = { ...base, email: 'sohail@colaberry.com', mgmtRole: 'marketing' };
const SALES = { ...base, email: 'ram@colaberry.com', mgmtRole: 'revenue' };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, mgmtRole: 'owner' };

beforeEach(() => { rows.clear(); decisions.length = 0; seq = 0; mockGroup.mockClear(); mockChat.mockReset(); jest.spyOn(console, 'warn').mockImplementation(() => undefined); });
/** Lets the after-the-answer work (auto-score, the Basecamp group) run. */
const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const SCORED = { items: QUESTIONS.map((q) => ({ key: q.key, score: 2, reason: 'clearly there' })) };
async function sentProposal(): Promise<string> {
  who = INTERN;
  const id = (await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' })).body.row.id;
  await request(app).post(`/api/board/role/proposals/${id}/send`);
  await settle();
  return id;
}

describe('GET /api/board/role', () => {
  it('a manager gets their role tab; an intern gets none but sees their own proposals', async () => {
    who = MGR;
    expect((await request(app).get('/api/board/role')).body.tab).toMatchObject({ label: 'Marketing', canViewAs: false });
    who = INTERN;
    const r = await request(app).get('/api/board/role');
    expect(r.status).toBe(200);
    expect(r.body.tab).toBeNull();
    expect(r.body.domains[0]).toMatchObject({ domainKey: 'marketing', builder: 'Sarbjit Kaur', holders: 2 });
  });
  it('View as: Ali 200, anyone else 403, an unknown role 400', async () => {
    who = ALI;
    expect((await request(app).get('/api/board/role?as=revenue')).body.tab).toMatchObject({ label: 'Revenue', domains: ['sales'], viewingAs: true });
    expect((await request(app).get('/api/board/role?as=ceo')).status).toBe(400);
    who = MGR;
    expect((await request(app).get('/api/board/role?as=revenue')).status).toBe(403);
  });
  it('OWN2b: the catalog carries each capability\'s implementation status (unknown when the record has none), schema-checked', async () => {
    mockExtraCaps = [{ capability_id: 'marketing.seo', name: 'SEO audit', business_outcome: 'Finds broken pages.', implementation_state: 'implemented' },
      { capability_id: 'marketing.ads', name: 'Ad spend watch', business_outcome: 'Flags waste.', implementation_state: 'partial' },
      { capability_id: 'marketing.odd', name: 'Odd one', business_outcome: 'A record with a state the schema does not know.', implementation_state: 'shipped-ish' }];
    try {
      who = MGR;
      const r = await request(app).get('/api/board/role/catalog?domain=marketing');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ domainKey: 'marketing', capabilities: [
        { capabilityKey: 'marketing.funnel', title: 'Funnel analysis', outcome: 'Know which step leaks.', status: 'unknown' },
        { capabilityKey: 'marketing.seo', title: 'SEO audit', outcome: 'Finds broken pages.', status: 'implemented' },
        { capabilityKey: 'marketing.ads', title: 'Ad spend watch', outcome: 'Flags waste.', status: 'partial' },
        { capabilityKey: 'marketing.odd', title: 'Odd one', outcome: 'A record with a state the schema does not know.', status: 'unknown' }] });
      expect((await request(app).get('/api/board/role/catalog?domain=Marketing!')).status).toBe(400);
      who = SALES;
      expect((await request(app).get('/api/board/role/catalog?domain=marketing')).status).toBe(403);
    } finally { mockExtraCaps = []; }
  });
  it('OWN2b (A35): an already-built catalog pick is refused 409 AlreadyBuilt on proposals and requests; nothing stored, nothing scored', async () => {
    mockExtraCaps = [{ capability_id: 'marketing.seo', name: 'SEO audit', business_outcome: 'Finds broken pages.', implementation_state: 'implemented' },
      { capability_id: 'marketing.ads', name: 'Ad spend watch', business_outcome: 'Flags waste.', implementation_state: 'partial' }];
    try {
      who = INTERN;
      const p = await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.seo' });
      expect([p.status, p.body.error_class]).toEqual([409, 'AlreadyBuilt']);
      who = MGR;
      const r = await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', capabilityKey: 'marketing.seo' });
      expect([r.status, r.body.error_class]).toEqual([409, 'AlreadyBuilt']);
      await settle();
      expect(rows.size).toBe(0);
      expect(mockChat).not.toHaveBeenCalled();
      expect((await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', capabilityKey: 'marketing.ads' })).status).toBe(201);
      who = INTERN;
      expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' })).status).toBe(201);
    } finally { mockExtraCaps = []; }
  });
  it('OWN1: the server keeps no view-as state: every ?as= read is the role, a plain read is the owner, and a non-owner never views as', async () => {
    who = ALI;
    for (let i = 0; i < 3; i++) expect((await request(app).get('/api/board/role?as=revenue')).body.tab).toMatchObject({ label: 'Revenue', viewingAs: true });
    expect((await request(app).get('/api/board/role')).body.tab).toMatchObject({ viewingAs: false });
    expect((await request(app).get('/api/board/role?as=revenue')).body.tab).toMatchObject({ viewingAs: true });
    who = MGR;
    expect((await request(app).get('/api/board/role?as=revenue')).status).toBe(403);
    const plain = await request(app).get('/api/board/role');
    expect(plain.status).toBe(200); expect(plain.body.tab ? plain.body.tab.viewingAs : false).toBe(false);
  });
});

describe('the chain through the routes', () => {
  it('propose (twice = one row) -> send -> manager approves -> Ali approves; wrong people refused', async () => {
    who = INTERN;
    const a = await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' });
    expect(a.status).toBe(201);
    expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' })).status).toBe(200);
    expect(rows.size).toBe(1);
    const id = a.body.row.id;
    expect((await request(app).post(`/api/board/role/proposals/${id}/send`)).body.row.status).toBe('with_manager');
    expect((await request(app).post(`/api/board/role/proposals/${id}/send`)).body.changed).toBe(false); // double click
    expect((await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' })).status).toBe(403); // intern
    who = SALES;
    expect((await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' })).status).toBe(403); // other domain
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' })).body.row.status).toBe('with_ali');
    expect((await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' })).body.changed).toBe(false);
    who = ALI;
    expect((await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' })).body.row.status).toBe('approved');
    expect(decisions.map((d) => d.stage)).toEqual(['send', 'manager', 'final']);
  });
  it('an intern cannot propose for another domain; bad input is 400; an unknown capability is 400', async () => {
    who = INTERN;
    expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'sales', title: 'Some', summary: 'x'.repeat(50) })).status).toBe(403);
    expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', title: 'Some', summary: 'short' })).status).toBe(400);
    expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', title: 'T', summary: 'x'.repeat(4001) })).status).toBe(400);
    expect((await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.nope' })).status).toBe(400);
    expect((await request(app).post('/api/board/role/proposals/not-a-uuid/send')).status).toBe(400);
  });
  it('a manager request goes straight to Ali; another domain\'s manager is refused', async () => {
    who = MGR;
    const r = await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', title: 'Spend check', summary: 'Flag any campaign that spent more than last week with fewer leads.' });
    expect(r.body.row).toMatchObject({ status: 'with_ali', source: 'manager' });
    who = SALES;
    expect((await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' })).status).toBe(403);
  });
  it('scoring: manager only, kept once made, 503 when the AI fails twice', async () => {
    who = INTERN;
    const id = (await request(app).post('/api/board/role/proposals').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' })).body.row.id;
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`)).status).toBe(403);
    who = MGR;
    mockChat.mockRejectedValue(new Error('down'));
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`)).status).toBe(503);
    mockChat.mockResolvedValue({ items: QUESTIONS.map((q) => ({ key: q.key, score: 2, reason: 'clearly there' })) });
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`)).body.row.score.total).toBe(14);
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`)).body.changed).toBe(false);
    expect((await request(app).post(`/api/board/role/proposals/${id}/override`).send({ items: [{ key: 'rungs', score: 1 }] })).body.row.scoreOverride.total).toBe(13);
    expect((await request(app).post(`/api/board/role/proposals/${id}/override`).send({ items: [{ key: 'rungs', score: 5 }] })).status).toBe(400);
  });
  it('research import: adds once, refuses a bad block, other domain 403', async () => {
    who = INTERN;
    const md = '```capabilities\n[{"capability_id":"marketing.funnel"},{"title":"Spend check","summary":"Flag campaigns spending more for fewer leads"}]\n```';
    expect((await request(app).post('/api/board/role/research').send({ domainKey: 'marketing', markdown: md })).body).toMatchObject({ added: 2, existing: 0 });
    expect((await request(app).post('/api/board/role/research').send({ domainKey: 'marketing', markdown: md })).body).toMatchObject({ added: 0, existing: 2 });
    expect((await request(app).post('/api/board/role/research').send({ domainKey: 'marketing', markdown: 'no block' })).status).toBe(422);
    expect((await request(app).post('/api/board/role/research').send({ domainKey: 'sales', markdown: md })).status).toBe(403);
  });
});

describe('Online now + messages', () => {
  it('lists people with names and peer keys, never emails', async () => {
    who = INTERN;
    mockOnline.mockResolvedValue({ people: [{ peerKey: null, name: 'Sohail', relation: 'Your manager · Marketing', kind: 'employee', status: 'live', lastSeen: null }], emailByPeer: new Map() });
    const r = await request(app).get('/api/board/online');
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('@');
  });
  it('opening a thread with someone not in my list is 403', async () => {
    who = INTERN;
    mockOnline.mockResolvedValue({ people: [], emailByPeer: new Map() });
    expect((await request(app).post('/api/board/messages/open').send({ peerKey: '11111111-1111-4111-8111-111111111111' })).status).toBe(403);
    expect((await request(app).post('/api/board/messages/open').send({ peerKey: 'x' })).status).toBe(400);
  });
});

describe('View as is read only (AB1.1)', () => {
  it('Ali posts /decide with as:marketing -> 403 ViewAsIsReadOnly, no decision row, no status change', async () => {
    const id = await sentProposal();
    const before = decisions.length;
    who = ALI;
    const r = await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve', as: 'marketing' });
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('ViewAsIsReadOnly');
    expect(decisions.length).toBe(before);
    expect(rows.get(id).status).toBe('with_manager');
  });
  it('every other write under /api/board/role refuses `as` too (body or query); reading with ?as= still works', async () => {
    const id = await sentProposal();
    mockChat.mockClear(); // the send's own auto-score is not what this checks
    who = ALI;
    const writes: Array<[string, Record<string, unknown>]> = [
      [`/api/board/role/proposals/${id}/send`, { as: 'marketing' }],
      [`/api/board/role/proposals/${id}/score?as=marketing`, {}],
      [`/api/board/role/proposals/${id}/override`, { items: [{ key: 'rungs', score: 1 }], as: 'marketing' }],
      ['/api/board/role/requests?as=marketing', { domainKey: 'marketing', capabilityKey: 'marketing.funnel' }],
      ['/api/board/role/draft', { domainKey: 'marketing', need: 'a need long enough', as: 'marketing' }],
      ['/api/board/role/research', { domainKey: 'marketing', markdown: 'x', as: 'marketing' }],
      ['/api/board/role/proposals', { domainKey: 'marketing', capabilityKey: 'marketing.funnel', as: 'marketing' }],
    ];
    for (const [url, body] of writes) {
      const r = await request(app).post(url).send(body);
      expect([url, r.status, r.body.error_class]).toEqual([url, 403, 'ViewAsIsReadOnly']);
    }
    expect((await request(app).put(`/api/board/role/proposals/${id}?as=marketing`).send({ title: 'x', summary: 'y' })).status).toBe(403);
    expect(mockChat).not.toHaveBeenCalled();
    expect((await request(app).get('/api/board/role?as=marketing')).status).toBe(200);
  });
});

describe('the AI score (AB1.3)', () => {
  it('scores by itself when a proposal reaches the manager; the button then keeps it; rescore redoes it', async () => {
    mockChat.mockResolvedValue(SCORED);
    const id = await sentProposal();
    expect(rows.get(id).score.total).toBe(14);
    expect(mockChat).toHaveBeenCalledTimes(1);
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`)).body.changed).toBe(false);
    expect((await request(app).post(`/api/board/role/proposals/${id}/score`).send({ rescore: true })).body.changed).toBe(true);
    expect(mockChat).toHaveBeenCalledTimes(2);
  });
  it('a failed auto-score leaves it unscored ("Not scored yet") and the send still stands', async () => {
    mockChat.mockRejectedValue(new Error('down'));
    const id = await sentProposal();
    expect(rows.get(id)).toMatchObject({ status: 'with_manager', score: null });
  });
  it('the /score body is checked: anything but {rescore: boolean} is a 400', async () => {
    const id = await sentProposal();
    who = MGR;
    for (const body of [{ rescore: 'yes' }, { other: 1 }]) expect((await request(app).post(`/api/board/role/proposals/${id}/score`).send(body)).status).toBe(400);
  });
  it('the override keeps the AI original beside the manager\'s numbers', async () => {
    mockChat.mockResolvedValue(SCORED);
    const id = await sentProposal();
    who = MGR;
    const r = await request(app).post(`/api/board/role/proposals/${id}/override`).send({ items: [{ key: 'rungs', score: 0 }] });
    expect(r.body.row.score.items.find((i: any) => i.key === 'rungs').score).toBe(2);
    expect(r.body.row.scoreOverride).toMatchObject({ total: 12, by: MGR.email });
  });
});

describe("the manager's own request (AB1.4)", () => {
  it('a 4,001-character summary is a 400; a catalog pick lands as a with_ali row from the manager', async () => {
    who = MGR;
    expect((await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', title: 'Spend check', summary: 'x'.repeat(4001) })).status).toBe(400);
    const r = await request(app).post('/api/board/role/requests').send({ domainKey: 'marketing', capabilityKey: 'marketing.funnel' });
    expect(r.status).toBe(201);
    expect(r.body.row).toMatchObject({ status: 'with_ali', source: 'manager', capabilityKey: 'marketing.funnel', title: 'Funnel analysis', proposedBy: MGR.email });
  });
  it('/role/draft: the manager gets a draft and its summary; others 403; a short need 400; the AI failing twice 503', async () => {
    const draft = { title: 'Spend check', outcome: 'Catch overspend', users: 'Marketing manager', tools_data: 'Ads export', must_not: 'Change budgets',
      proof: 'Flag matches the export', rungs: 'R1 to R3', approver: 'the Marketing manager', switch_off: 'If false flags pass 20%' };
    who = MGR;
    mockChat.mockResolvedValue(draft);
    const r = await request(app).post('/api/board/role/draft').send({ domainKey: 'marketing', need: 'Tell me when spend rises but leads fall.' });
    expect(r.status).toBe(200);
    expect(r.body.draft).toEqual(draft);
    expect(r.body.summary).toContain('Must NOT do: Change budgets');
    expect(rows.size).toBe(0); // a draft files nothing
    expect((await request(app).post('/api/board/role/draft').send({ domainKey: 'marketing', need: 'short' })).status).toBe(400);
    mockChat.mockRejectedValue(new Error('down'));
    expect((await request(app).post('/api/board/role/draft').send({ domainKey: 'marketing', need: 'Tell me when spend rises but leads fall.' })).status).toBe(503);
    who = SALES;
    expect((await request(app).post('/api/board/role/draft').send({ domainKey: 'marketing', need: 'Tell me when spend rises but leads fall.' })).status).toBe(403);
  });
});

describe('the Basecamp group on approval (AB4.2)', () => {
  it('opens once on the final approval, not on a repeat, and not before', async () => {
    const id = await sentProposal();
    who = MGR;
    await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' });
    await settle();
    expect(mockGroup).not.toHaveBeenCalled();
    who = ALI;
    await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' });
    await request(app).post(`/api/board/role/proposals/${id}/decide`).send({ verdict: 'approve' });
    await settle();
    expect(mockGroup).toHaveBeenCalledTimes(1);
    expect(mockGroup.mock.calls[0]).toEqual([expect.objectContaining({ id, capabilityKey: 'marketing.funnel' })]);
  });
});

describe('messages: send, read, mark read (AB2.1)', () => {
  const ROOM = '22222222-2222-4222-8222-222222222222';
  it('lists my conversations with an unread count, validated, and no emails', async () => {
    who = INTERN;
    mockDm.listConversations.mockResolvedValue([
      { roomId: ROOM, peerId: 'peer-1', peerName: 'Sohail', lastMessage: 'See [capability:x]', lastAt: '2026-12-08T15:00:00Z', unread: true },
      { roomId: '33333333-3333-4333-8333-333333333333', peerId: 'peer-2', peerName: 'Ali', lastMessage: 'ok', lastAt: '2026-12-07T15:00:00Z', unread: false }]);
    const r = await request(app).get('/api/board/messages');
    expect(r.status).toBe(200);
    expect(r.body.unread).toBe(1);
    expect(r.body.conversations[0]).toEqual({ roomId: ROOM, peerKey: 'peer-1', peerName: 'Sohail', lastMessage: 'See [capability:x]', lastAt: '2026-12-08T15:00:00.000Z', unread: true });
  });
  it("reads a thread: text, when, mine; never another person's enrollment id", async () => {
    who = INTERN;
    mockDm.listDmMessages.mockResolvedValue({ messages: [{ enrollment_id: 'enr-me', content: 'hi', created_at: '2026-12-08T15:00:00Z' }, { enrollment_id: 'enr-other', content: 'yo', created_at: '2026-12-08T15:01:00Z' }] });
    const r = await request(app).get(`/api/board/messages/${ROOM}`);
    expect(r.body.messages).toEqual([{ content: 'hi', at: '2026-12-08T15:00:00.000Z', mine: true }, { content: 'yo', at: '2026-12-08T15:01:00.000Z', mine: false }]);
    expect(JSON.stringify(r.body)).not.toContain('enr-other');
    expect((await request(app).get('/api/board/messages/not-a-room')).status).toBe(400);
  });
  it('sends up to 4,000 characters; 4,001 or empty is a 400 and nothing is sent', async () => {
    who = INTERN;
    mockDm.sendDmMessage.mockResolvedValue({ id: 'm1' });
    expect((await request(app).post(`/api/board/messages/${ROOM}`).send({ content: 'x'.repeat(4000) })).status).toBe(201);
    expect((await request(app).post(`/api/board/messages/${ROOM}`).send({ content: 'x'.repeat(4001) })).status).toBe(400);
    expect((await request(app).post(`/api/board/messages/${ROOM}`).send({ content: '   ' })).status).toBe(400);
    expect(mockDm.sendDmMessage).toHaveBeenCalledTimes(1);
  });
  it('a room that is not mine is 403; mark read works on mine', async () => {
    who = INTERN;
    mockDm.sendDmMessage.mockRejectedValue(Object.assign(new Error('not a member'), { error_class: 'ForbiddenError' }));
    const r = await request(app).post(`/api/board/messages/${ROOM}`).send({ content: 'hello' });
    expect([r.status, r.body.error_class]).toEqual([403, 'NotYourConversation']);
    mockDm.markDmRead.mockResolvedValue(undefined);
    expect((await request(app).post(`/api/board/messages/${ROOM}/read`)).body).toEqual({ ok: true });
    expect(mockDm.markDmRead).toHaveBeenCalledWith('enr-me', ROOM);
    expect((await request(app).post('/api/board/messages/nope/read')).status).toBe(400);
  });
});
