/** AB3.2, AB4.1, AB4.3 (CC-20261205-sch1): pause, the manager's tool step and the hand-over, through the routes. */
jest.mock('../../config/database', () => {
  const { Sequelize } = jest.requireActual('sequelize');
  return { sequelize: new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false }) };
});
const mockLinks = new Map<string, any>();
jest.mock('../../services/board/capabilityRequests', () => ({
  linkFor: jest.fn(async (id: string) => mockLinks.get(id) ?? null),
  managerDecide: jest.fn(async (id: string, verdict: string, note: string, by: string) => {
    const l = mockLinks.get(id); if (l.managerVerdict) return { row: l, changed: false };
    Object.assign(l, { managerVerdict: verdict, managerNote: note, managerBy: by }); return { row: l, changed: true };
  }),
}));

import express from 'express';
import request from 'supertest';
import { buildRoutes } from '../board/boardBuildRoutes';
import type { BoardStory } from '../../services/board/boardStories';

const rows = new Map<string, any>();
const decisions: any[] = [];
const store: any = {
  get: jest.fn(async (id: string) => rows.get(id) ?? null),
  move: jest.fn(async (id: string, from: string, to: string, d: any) => { const r = rows.get(id); if (r.status !== from) return { row: null, changed: false }; r.status = to; decisions.push({ id, ...d }); return { row: r, changed: true }; }),
  // Same guard as the SQL: the status, and the note not already this one (a double click on "Not yet" writes one row).
  note: jest.fn(async (id: string, status: string, d: any) => { const r = rows.get(id); if (r.status !== status || r.handoverNote === d.note) return { row: null, changed: false }; r.handoverNote = d.note; decisions.push({ id, ...d }); return { row: r, changed: true }; }),
  create: jest.fn(async (p: any) => {
    const old = [...rows.values()].find((r) => r.domainKey === p.domainKey && r.capabilityKey === p.capabilityKey);
    if (old) return { row: old, created: false };
    const row = { id: '00000000-0000-4000-8000-0000000000c1', ...p }; rows.set(row.id, row); return { row, created: true };
  }),
  pause: jest.fn(async (id: string, note: string | null, d: any) => {
    const r = rows.get(id); if ((note == null) === (r.pausedNote == null)) return { row: null, changed: false };
    r.pausedNote = note; decisions.push({ id, stage: 'pause', note, ...d }); return { row: r, changed: true };
  }),
};
let l4 = true;
const st = (s: string, verified: boolean): BoardStory => ({ id: s, projectId: 'p', storyId: s, title: s, status: 'x', position: 1, verified, verifiedAt: null, dueOn: null, blockedBy: [], release: null, isTurn: false });
const facts = jest.fn(async () => ({ requests: [], stories: new Map([['marketing', ['L0-CHOOSE', 'L1-BY-HAND', 'L2-IN-THE-APP', 'L3-TOOL-REQUEST', 'L4-AGENT-WATCHED']
  .map((x) => st(`marketing.CAP.funnel.${x}`, x !== 'L4-AGENT-WATCHED' || l4))]]) }));

let who: any;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { (req as any).board = who; next(); });
app.use(buildRoutes({ store, facts }));

const P = '00000000-0000-4000-8000-000000000001', REQ = '00000000-0000-4000-8000-0000000000aa';
const base = { name: 'x', known: true, sections: [], govMember: false, govProjects: [], isApprover: false, mgmtRole: null, agentDomains: [] as string[], sessionId: 's' };
const INTERN = { ...base, email: 'sarbjit@x.com', agentDomains: ['marketing'] };
const MGR = { ...base, email: 'sohail@colaberry.com', mgmtRole: 'marketing' };
const SALES = { ...base, email: 'ram@colaberry.com', mgmtRole: 'revenue' };
const ALI = { ...base, email: 'ali@colaberry.com', isApprover: true, mgmtRole: 'owner' };

beforeEach(() => {
  rows.clear(); decisions.length = 0; mockLinks.clear(); l4 = true;
  rows.set(P, { id: P, domainKey: 'marketing', capabilityKey: 'marketing.funnel', status: 'approved', proposedBy: INTERN.email, pausedNote: null });
  mockLinks.set(REQ, { requestId: REQ, domainKey: 'marketing', capabilityKey: 'marketing.funnel', managerVerdict: null, managerNote: '' });
});

describe('the hand-over (AB4.3)', () => {
  it('the manager confirms after L4 verifies: Delivered', async () => {
    who = MGR;
    const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
    expect(r.status).toBe(200);
    expect(rows.get(P).status).toBe('delivered');
    expect(decisions[0]).toMatchObject({ stage: 'handover', verdict: 'confirm', by: MGR.email });
  });
  it('Delivered only after L4 verifies', async () => {
    who = MGR; l4 = false;
    const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
    expect(r.status).toBe(409);
    expect(r.body.error_class).toBe('L4NotVerified');
    expect(rows.get(P).status).toBe('approved');
  });
  it('"Not yet" keeps it at L4 with the note; a note is required', async () => {
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'not_yet' })).status).toBe(400);
    const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'not_yet', note: 'It skipped the Friday report.' });
    expect(r.status).toBe(200);
    expect(rows.get(P).status).toBe('approved');
    expect(decisions[0]).toMatchObject({ verdict: 'not_yet', note: 'It skipped the Friday report.' });
  });
  it('the wrong manager and the intern are refused', async () => {
    for (const w of [SALES, INTERN]) {
      who = w;
      const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
      expect(r.status).toBe(403);
    }
    expect(rows.get(P).status).toBe('approved');
  });
  it('confirming twice changes nothing the second time', async () => {
    who = MGR;
    await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
    const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
    expect(r.body.changed).toBe(false);
    expect(decisions).toHaveLength(1);
  });
  it('"Not yet" pressed twice with the same note writes one decision', async () => {
    who = MGR;
    const send = () => request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'not_yet', note: 'It skipped the Friday report.' });
    expect((await send()).body.changed).toBe(true);
    expect((await send()).body.changed).toBe(false);
    expect(decisions).toHaveLength(1);
    expect(rows.get(P).handoverNote).toBe('It skipped the Friday report.');
  });
  it('Ali confirms as himself; from View as he is refused and nothing is written (AB1.1)', async () => {
    who = ALI;
    const r = await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm', as: 'marketing' });
    expect(r.status).toBe(403);
    expect(r.body.error_class).toBe('ViewAsIsReadOnly');
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause?as=marketing`).send({ pause: true, note: 'stop it' })).status).toBe(403);
    expect((await request(app).post(`/api/board/role/tool-requests/${REQ}/decide`).send({ verdict: 'approve', as: 'marketing' })).status).toBe(403);
    expect(decisions).toHaveLength(0);
    expect(rows.get(P).status).toBe('approved');
    await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'confirm' });
    expect(decisions[0]).toMatchObject({ by: ALI.email, viewingAs: null });
  });
  it('bad input is a 400 and an unknown id a 404', async () => {
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/not-an-id/handover`).send({ verdict: 'confirm' })).status).toBe(400);
    expect((await request(app).post(`/api/board/role/proposals/${P}/handover`).send({ verdict: 'ship_it' })).status).toBe(400);
    expect((await request(app).post('/api/board/role/proposals/00000000-0000-4000-8000-000000000009/handover').send({ verdict: 'confirm' })).status).toBe(404);
  });
});

describe('Paused (AB3.2)', () => {
  it('a manager pauses with why and resumes; twice records once', async () => {
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: true, note: 'CRM export first' })).status).toBe(200);
    expect(rows.get(P).pausedNote).toBe('CRM export first');
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: true, note: 'again' })).body.changed).toBe(false);
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: false })).status).toBe(200);
    expect(rows.get(P).pausedNote).toBeNull();
    expect(decisions).toHaveLength(2);
  });
  it('a pause needs a reason; the intern cannot pause; a capability not being built cannot be paused', async () => {
    who = MGR;
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: true })).status).toBe(400);
    who = INTERN;
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: true, note: 'stop' })).status).toBe(403);
    who = MGR; rows.get(P).status = 'with_ali';
    expect((await request(app).post(`/api/board/role/proposals/${P}/pause`).send({ pause: true, note: 'stop' })).status).toBe(409);
  });
});

describe("the manager's tool step (AB4.1)", () => {
  it('the manager answers; a repeat changes nothing', async () => {
    who = MGR;
    const r = await request(app).post(`/api/board/role/tool-requests/${REQ}/decide`).send({ verdict: 'approve' });
    expect(r.status).toBe(200);
    expect(mockLinks.get(REQ)).toMatchObject({ managerVerdict: 'approve', managerBy: MGR.email });
    expect((await request(app).post(`/api/board/role/tool-requests/${REQ}/decide`).send({ verdict: 'decline', note: 'nope' })).body.changed).toBe(false);
  });
  it('No needs a reason; another domain\'s manager is refused; an unlinked request is a 404', async () => {
    who = MGR;
    expect((await request(app).post(`/api/board/role/tool-requests/${REQ}/decide`).send({ verdict: 'decline' })).status).toBe(400);
    who = SALES;
    expect((await request(app).post(`/api/board/role/tool-requests/${REQ}/decide`).send({ verdict: 'approve' })).status).toBe(403);
    expect((await request(app).post('/api/board/role/tool-requests/00000000-0000-4000-8000-0000000000bb/decide').send({ verdict: 'approve' })).status).toBe(404);
  });
});

describe('Already started (AB1.2)', () => {
  const body = { domainKey: 'marketing', capabilityKey: 'marketing.funnel_started', title: 'Funnel analysis' };
  it('a capability whose L0-L4 stories exist enters as already_started, at the manager; twice = one row', async () => {
    who = INTERN;
    facts.mockImplementationOnce(async () => ({ requests: [], stories: new Map([['marketing', [st('marketing.CAP.funnel_started.L0-CHOOSE', true)]]]) }));
    const r = await request(app).post('/api/board/role/already-started').send(body);
    expect(r.status).toBe(201);
    expect(r.body.row).toMatchObject({ source: 'already_started', status: 'with_manager', proposedBy: INTERN.email });
    facts.mockImplementationOnce(async () => ({ requests: [], stories: new Map([['marketing', [st('marketing.CAP.funnel_started.L0-CHOOSE', true)]]]) }));
    expect((await request(app).post('/api/board/role/already-started').send(body)).status).toBe(200);
    expect([...rows.values()].filter((x) => x.source === 'already_started')).toHaveLength(1);
  });
  it('not started (no stories) is a 409; another domain 403; bad input 400', async () => {
    who = INTERN;
    const r = await request(app).post('/api/board/role/already-started').send({ ...body, capabilityKey: 'marketing.nothing_here' });
    expect([r.status, r.body.error_class]).toEqual([409, 'NotStarted']);
    expect((await request(app).post('/api/board/role/already-started').send({ ...body, domainKey: 'sales' })).status).toBe(403);
    expect((await request(app).post('/api/board/role/already-started').send({ domainKey: 'marketing' })).status).toBe(400);
  });
});
