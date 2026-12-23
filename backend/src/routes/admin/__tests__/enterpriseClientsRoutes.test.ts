/**
 * W32: Admin, Enterprise clients. Every route is admin-only (asserted per route against the live
 * Express stack), the path is classified for the section gate, and an action's refusal reaches
 * the page as its own status and reason.
 */
import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const mockFindAll = jest.fn();
const mockFindByPk = jest.fn();
const mockSendOptions = jest.fn();
const mockDraft = jest.fn();
const mockSendProposal = jest.fn();
const mockSigned = jest.fn();
const mockLost = jest.fn();

jest.mock('../../../config/database', () => ({ sequelize: { fake: true } }));
jest.mock('../../../models/EnterpriseIntake', () => ({
  __esModule: true,
  default: { findAll: (...a: any[]) => mockFindAll(...a), findByPk: (...a: any[]) => mockFindByPk(...a) },
}));
jest.mock('../../../models/ProjectUnderstandingRecord', () => ({ __esModule: true, default: { findByPk: jest.fn().mockResolvedValue({ items: [{ dimension: 'systems', value: 'McLeod' }] }) } }));
const mockDemoView = jest.fn();
jest.mock('../../../services/enterpriseIntake/enterpriseIntakeDemo', () => ({ clientDemoView: (...a: any[]) => mockDemoView(...a) }));
jest.mock('../../../services/enterpriseIntake/enterpriseIntakeSync', () => ({ stageOf: () => 'Interviewed' }));
const mockViewAs = jest.fn();
jest.mock('../../../services/enterpriseIntake/enterpriseClientViewAs', () => ({ clientViewAsUrl: (...a: any[]) => mockViewAs(...a) }));
const mockBusinessAccount = jest.fn();
jest.mock('../../../services/enterpriseIntake/enterpriseClientBusinessAccount', () => ({ businessAccountFor: (...a: any[]) => mockBusinessAccount(...a) }));
jest.mock('../../../services/enterpriseIntake/enterpriseIntakeActions', () => {
  class ActionRefused extends Error {
    constructor(message: string, readonly status = 409) {
      super(message);
    }
  }
  return {
    ActionRefused,
    PRICE_PLACEHOLDER: '[Ali to add the investment]',
    sendOptionsEmail: (...a: any[]) => mockSendOptions(...a),
    draftProposal: (...a: any[]) => mockDraft(...a),
    sendProposal: (...a: any[]) => mockSendProposal(...a),
    markSigned: (...a: any[]) => mockSigned(...a),
    markLost: (...a: any[]) => mockLost(...a),
  };
});

const mockRerun = jest.fn();
jest.mock('../../../services/enterpriseIntake/companyDossierStore', () => ({ rerunResearch: (...a: any[]) => mockRerun(...a) }));

/* eslint-disable import/first */
import routes from '../enterpriseClientsRoutes';
import { env } from '../../../config/env';
import { ActionRefused } from '../../../services/enterpriseIntake/enterpriseIntakeActions';
/* eslint-enable import/first */

const ID = '11111111-2222-4333-8444-555555555555';
const BASE = '/api/admin/enterprise-clients';

const admin = () => `Bearer ${jwt.sign({ id: 'a', email: 'admin@example.test', role: 'admin' }, env.jwtSecret, { expiresIn: '5m' })}`;
const ali = () => `Bearer ${jwt.sign({ id: 'ali', email: 'ali@colaberry.com', role: 'admin' }, env.jwtSecret, { expiresIn: '5m' })}`;

function app(): Express {
  const a = express();
  a.use(express.json());
  a.use(routes);
  return a;
}

const ROW = {
  id: ID, company: 'Acme Logistics', full_name: 'Dana Reyes', role: 'COO', email: 'dana@acme.test', service: 'Build',
  start_timing: 'This quarter', people_count: 4, hours_per_week: '20.0', createdAt: new Date(), interviewed_at: new Date(),
  bc_todolist_id: '101', understanding_id: 'u-1', pilot_options: [{ title: 'Order intake agent' }], bc_project_id: null, org_id: 'org-1',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockFindAll.mockResolvedValue([ROW]);
  mockFindByPk.mockResolvedValue(ROW);
});

describe('every route is admin-only', () => {
  const routesList: Array<[string, string]> = [
    ['get', BASE],
    ['get', `${BASE}/${ID}`],
    ['post', `${BASE}/${ID}/options-email`],
    ['post', `${BASE}/${ID}/proposal/draft`],
    ['post', `${BASE}/${ID}/proposal/send`],
    ['post', `${BASE}/${ID}/signed`],
    ['post', `${BASE}/${ID}/lost`],
    ['post', `${BASE}/${ID}/view-as`],
    ['put', `${BASE}/${ID}/engagement`],
    ['post', `${BASE}/${ID}/research/rerun`],
  ];

  it('the router has exactly these routes, each behind requireAdmin', () => {
    const stack = (routes as any).stack.filter((l: any) => l.route);
    expect(stack.map((l: any) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`).sort()).toEqual(
      routesList.map(([m, p]) => `${m} ${p.replace(ID, ':id')}`).sort(),
    );
    for (const l of stack) expect(l.route.stack.map((s: any) => s.name)).toContain('requireAdmin');
  });

  it.each(routesList)('%s %s refuses no token', async (method, path) => {
    const res = await (request(app()) as any)[method](path).send({});
    expect(res.status).toBe(401);
  });
});

describe('research again (2026-12-22)', () => {
  it('queues the research for an admin and says so', async () => {
    mockRerun.mockResolvedValue('queued');
    const res = await request(app()).post(`${BASE}/${ID}/research/rerun`).set('Authorization', admin()).send({});
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, result: 'queued' });
    expect(mockRerun).toHaveBeenCalledWith(ID);
  });

  it('refuses a client whose interview is not finished, and an unknown client', async () => {
    mockRerun.mockResolvedValueOnce('not_interviewed');
    const early = await request(app()).post(`${BASE}/${ID}/research/rerun`).set('Authorization', admin()).send({});
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/interview is not finished/);
    mockRerun.mockResolvedValueOnce('missing');
    expect((await request(app()).post(`${BASE}/${ID}/research/rerun`).set('Authorization', admin()).send({})).status).toBe(404);
    // A malformed id never reaches the service.
    expect((await request(app()).post(`${BASE}/not-a-uuid/research/rerun`).set('Authorization', admin()).send({})).status).toBe(404);
    expect(mockRerun).toHaveBeenCalledTimes(2);
  });

  it('refuses while a run is in flight instead of resetting it (no second paid run)', async () => {
    mockRerun.mockResolvedValueOnce('running');
    const res = await request(app()).post(`${BASE}/${ID}/research/rerun`).set('Authorization', admin()).send({});
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already running/);
  });
});

describe('reads', () => {
  it('lists clients with their stage, figures and list link', async () => {
    const res = await request(app()).get(BASE).set('Authorization', admin());
    expect(res.status).toBe(200);
    expect(res.body.clients[0]).toMatchObject({ company: 'Acme Logistics', stage: 'Interviewed', hoursPerWeek: 20, hoursPerYear: 1040 });
  });

  it('L13.7: the demo is read fresh on every load and never cached', async () => {
    mockDemoView.mockResolvedValueOnce({ state: 'ready', commandCenterUrl: 'one' }).mockResolvedValueOnce({ state: 'ready', commandCenterUrl: 'two' });
    const get = () => request(app()).get(`${BASE}/${ID}`).set('Authorization', admin());
    const a = await get();
    expect(a.headers['cache-control']).toBe('no-store');
    expect(a.body.client.demo.commandCenterUrl).toBe('one');
    expect((await get()).body.client.demo.commandCenterUrl).toBe('two');
  });

  it('W41: one client carries its business account, looked up by the linked org', async () => {
    mockBusinessAccount.mockResolvedValueOnce({ id: 'org-1', name: 'Acme Logistics', status: 'active', members: 2, adminUrl: '/admin/business-accounts/org-1' });
    const res = await request(app()).get(`${BASE}/${ID}`).set('Authorization', admin());
    expect(mockBusinessAccount).toHaveBeenCalledWith('org-1');
    expect(res.body.client.businessAccount).toEqual({ id: 'org-1', name: 'Acme Logistics', status: 'active', members: 2, adminUrl: '/admin/business-accounts/org-1' });
  });

  it('W41: a client with no account yet says so with null', async () => {
    mockBusinessAccount.mockResolvedValueOnce(null);
    const res = await request(app()).get(`${BASE}/${ID}`).set('Authorization', admin());
    expect(res.body.client.businessAccount).toBeNull();
  });

  it('one client carries the write-up and the actions\' inputs', async () => {
    const res = await request(app()).get(`${BASE}/${ID}`).set('Authorization', admin());
    expect(res.body.client.writeup).toEqual([{ dimension: 'systems', value: 'McLeod' }]);
    expect(res.body.client.pricePlaceholder).toBe('[Ali to add the investment]');
  });

  it('EI1.1: the client page keeps exactly the same fields after the assembly moved to enterpriseClientDetail', async () => {
    mockDemoView.mockResolvedValue({ state: 'ready' });
    mockBusinessAccount.mockResolvedValue(null);
    // Every column set (null survives JSON; undefined would drop the key and hide a missing field).
    const cols = ['phone', 'website', 'department', 'process', 'required_return', 'other_deciders', 'lead_id', 'call_consent', 'interviewed_via',
      'transcript', 'research', 'options_email_subject', 'options_email_body', 'options_email_sent_at', 'proposal_subject', 'proposal_body',
      'proposal_drafted_at', 'proposal_sent_at', 'signed_at', 'lost_at', 'lost_reason', 'interview_mode', 'interview_scheduled_for',
      'meeting_start', 'client_files', 'ali_brief_sent_at'];
    mockFindByPk.mockResolvedValue({ ...ROW, ...Object.fromEntries(cols.map((k) => [k, null])) });
    const res = await request(app()).get(`${BASE}/${ID}`).set('Authorization', admin());
    expect(Object.keys(res.body.client).sort()).toEqual([
      'basecampUrl', 'businessAccount', 'callConsent', 'company', 'createdAt', 'demo', 'department', 'email', 'engagement', 'engagementOverride', 'fullName', 'hoursPerWeek',
      'hoursPerYear', 'id', 'interviewedAt', 'interviewedVia', 'leadId', 'lostAt', 'lostReason', 'optionsEmail', 'otherDeciders', 'peopleCount',
      'phone', 'pilotOptions', 'plan', 'pricePlaceholder', 'process', 'projectUrl', 'proposal', 'requiredReturn', 'research', 'researchAttempts', 'researchState', 'role', 'service',
      'signedAt', 'stage', 'startTiming', 'transcript', 'website', 'writeup',
    ]);
    expect(res.body.client.demo).toEqual({ state: 'ready' });
  });

  it('a bad id is a 404, not a database error', async () => {
    const res = await request(app()).get(`${BASE}/not-a-uuid`).set('Authorization', admin());
    expect(res.status).toBe(404);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });
});

describe('actions', () => {
  it('sends the options email with the edited subject and body', async () => {
    mockSendOptions.mockResolvedValue({ sent: true, already: false });
    const res = await request(app()).post(`${BASE}/${ID}/options-email`).set('Authorization', admin()).send({ subject: 'Your options', body: 'Hi Dana' });
    expect(res.status).toBe(200);
    expect(mockSendOptions).toHaveBeenCalledWith(ID, 'Your options', 'Hi Dana');
  });

  it('a missing subject is a 400 and sends nothing', async () => {
    const res = await request(app()).post(`${BASE}/${ID}/proposal/send`).set('Authorization', ali()).send({ body: 'x' });
    expect(res.status).toBe(400);
    expect(mockSendProposal).not.toHaveBeenCalled();
  });

  it('a refusal reaches the page with its status and reason', async () => {
    mockSendProposal.mockRejectedValue(new ActionRefused('Not sent: the investment has not been added yet.', 422));
    const res = await request(app()).post(`${BASE}/${ID}/proposal/send`).set('Authorization', ali()).send({ subject: 'P', body: 'B' });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain('investment');
  });

  it('marks lost with the reason', async () => {
    mockLost.mockResolvedValue(undefined);
    await request(app()).post(`${BASE}/${ID}/lost`).set('Authorization', admin()).send({ reason: 'Went with another vendor' });
    expect(mockLost).toHaveBeenCalledWith(ID, 'Went with another vendor');
  });
});

describe('Ali only (Ali, 2026-11-20: "proposals Ali only")', () => {
  const owner = () => `Bearer ${jwt.sign({ id: 'o', email: 'owner@example.test', role: 'super_admin' }, env.jwtSecret, { expiresIn: '5m' })}`;

  it('the proposal send and mark-signed routes carry requireAli; nothing else does', () => {
    const stack = (routes as any).stack.filter((l: any) => l.route);
    const guarded = stack
      .filter((l: any) => l.route.stack.some((s: any) => s.name === 'requireAli'))
      .map((l: any) => l.route.path)
      .sort();
    expect(guarded).toEqual([`${BASE}/:id/proposal/send`, `${BASE}/:id/signed`]);
  });

  it.each([
    ['proposal/send', { subject: 'P', body: 'B' }],
    ['signed', {}],
  ])('another admin is refused %s with a 403 and nothing happens', async (path, body) => {
    const res = await request(app()).post(`${BASE}/${ID}/${path}`).set('Authorization', admin()).send(body);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Only Ali can send a proposal or mark a client signed.');
    expect(mockSendProposal).not.toHaveBeenCalled();
    expect(mockSigned).not.toHaveBeenCalled();
  });

  it('Ali (by email) and the owner role may mark signed', async () => {
    mockSigned.mockResolvedValue({ projectId: '1', projectUrl: 'u' });
    expect((await request(app()).post(`${BASE}/${ID}/signed`).set('Authorization', ali()).send({})).status).toBe(200);
    expect((await request(app()).post(`${BASE}/${ID}/signed`).set('Authorization', owner()).send({})).status).toBe(200);
  });

  it('other admins keep every other step (draft the proposal, options email, lost)', async () => {
    mockDraft.mockResolvedValue({ subject: 's', body: 'b' });
    expect((await request(app()).post(`${BASE}/${ID}/proposal/draft`).set('Authorization', admin()).send({})).status).toBe(200);
  });
});

describe('EI2.1: see the client screen, read only', () => {
  const VIEW = 'https://enterprise.colaberry.ai/portal/view-as#t=RO.TOKEN.X&next=%2Fportal%2Fclient';
  it('an admin gets the read-only view link for this client, attributed to them, uncached', async () => {
    mockViewAs.mockResolvedValue({ ok: true, url: VIEW });
    const res = await request(app()).post(`${BASE}/${ID}/view-as`).set('Authorization', admin());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: VIEW });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(mockViewAs).toHaveBeenCalledWith(ROW, 'admin@example.test');
  });
  it('no business account yet: 409 with the sentence, no link', async () => {
    mockViewAs.mockResolvedValue({ ok: false, reason: 'no_account', message: 'This client has no business account yet, so there is no screen to see.' });
    const res = await request(app()).post(`${BASE}/${ID}/view-as`).set('Authorization', ali());
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'This client has no business account yet, so there is no screen to see.', reason: 'no_account' });
  });
  it.each([['not-a-uuid', false], [ID, true]])('unknown or malformed id (%s) is a 404 and mints nothing', async (id, known) => {
    if (known) mockFindByPk.mockResolvedValue(null);
    const res = await request(app()).post(`${BASE}/${id}/view-as`).set('Authorization', admin());
    expect(res.status).toBe(404);
    expect(mockViewAs).not.toHaveBeenCalled();
  });
  it('a database error goes to the error handler, not a link', async () => {
    mockViewAs.mockRejectedValue(new Error('db down'));
    const res = await request(app()).post(`${BASE}/${ID}/view-as`).set('Authorization', admin());
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('view-as#t=');
  });
});

describe('EV1.1: what the client signed up for (Ali Q1 A: the form answer, changeable by an admin)', () => {
  it('the list shows the engagement from the form answer, case-insensitively, with no override', async () => {
    const res = await request(app()).get(BASE).set('Authorization', admin());
    expect(res.body.clients[0]).toMatchObject({ engagement: 'build', engagementOverride: null });
  });

  it('an admin sets Guide; the same value twice writes once', async () => {
    const row: any = { ...ROW, service: 'build', engagement_override: null };
    row.update = jest.fn(async (v: any) => Object.assign(row, v));
    mockFindByPk.mockResolvedValue(row);
    const res = await request(app()).put(`${BASE}/${ID}/engagement`).set('Authorization', admin()).send({ engagement: 'guide' });
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({ engagement: 'guide', override: 'guide' });
    await request(app()).put(`${BASE}/${ID}/engagement`).set('Authorization', admin()).send({ engagement: 'guide' });
    expect(row.update).toHaveBeenCalledTimes(1);
  });

  it('null clears the choice back to the form answer', async () => {
    const row: any = { ...ROW, service: 'train', engagement_override: 'build' };
    row.update = jest.fn(async (v: any) => Object.assign(row, v));
    mockFindByPk.mockResolvedValue(row);
    const res = await request(app()).put(`${BASE}/${ID}/engagement`).set('Authorization', admin()).send({ engagement: null });
    expect(res.body.result).toEqual({ engagement: 'train', override: null });
  });

  it.each([[{ engagement: 'consult' }], [{}], [{ engagement: 'guide', extra: 1 }]])('a bad body %j is a 400 and writes nothing', async (body) => {
    mockFindByPk.mockClear();
    const res = await request(app()).put(`${BASE}/${ID}/engagement`).set('Authorization', admin()).send(body);
    expect(res.status).toBe(400);
    expect(mockFindByPk).not.toHaveBeenCalled();
  });

  it('an unknown or malformed client is a 404', async () => {
    mockFindByPk.mockResolvedValue(null);
    expect((await request(app()).put(`${BASE}/${ID}/engagement`).set('Authorization', admin()).send({ engagement: 'train' })).status).toBe(404);
    expect((await request(app()).put(`${BASE}/nope/engagement`).set('Authorization', admin()).send({ engagement: 'train' })).status).toBe(404);
  });
});
