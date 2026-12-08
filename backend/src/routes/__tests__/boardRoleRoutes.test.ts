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
    const row = { id, ...p, score: null, scoreOverride: null, createdAt: '2026-12-08T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z' };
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
jest.mock('../../services/agentDomain/capabilityRecord', () => ({ loadDomainMatrix: (d: string) => {
  if (d !== 'marketing') throw new Error('none');
  return { capabilities: [{ capability_id: 'marketing.funnel', name: 'Funnel analysis', business_outcome: 'Know which step leaks.' }] };
} }));
const mockChat = jest.fn();
jest.mock('../../services/agentDomain/capabilityScore', () => ({ ...jest.requireActual('../../services/agentDomain/capabilityScore'), openAiChat: (...a: unknown[]) => mockChat(...a) }));
const mockOnline = jest.fn();
jest.mock('../../services/board/boardOnline', () => ({ ...jest.requireActual('../../services/board/boardOnline'), onlineFor: (...a: unknown[]) => mockOnline(...a) }));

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

beforeEach(() => { rows.clear(); decisions.length = 0; seq = 0; jest.spyOn(console, 'warn').mockImplementation(() => undefined); });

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
    mockOnline.mockResolvedValue({ people: [{ peerKey: null, name: 'Sohail', relation: 'Your manager · Marketing', status: 'live', lastSeen: null }], emailByPeer: new Map() });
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
