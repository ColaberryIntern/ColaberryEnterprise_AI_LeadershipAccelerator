/** CC-20261222-tmag: the grant-ready routes' gates and input checks, through HTTP. The service logic is in grantReady.test.ts. */
jest.mock('../../config/database', () => {
  const { Sequelize } = jest.requireActual('sequelize');
  return { sequelize: new Sequelize('postgres://u:p@127.0.0.1:1/none', { logging: false }) };
});

import express from 'express';
import request from 'supertest';
import { grantReadyRoutes } from '../board/boardGrantReadyRoutes';
import type { GrantReadyDeps } from '../../services/board/grantReady';

const ID = 'a3d013b3-f1f0-45b7-98d4-626994b94d86';
const writes: string[] = [];
let role: string | null = 'super_admin';
const deps: GrantReadyDeps = {
  loadRows: async () => [{ id: ID, title: 'Tool for Maru', requestedBy: 'mihret@example.com', domainKey: 'product_experience', agentId: 'a1',
    agentName: 'ProductExperienceDomainAgent', toolName: 'design_token_drift_scan', capabilityId: 'product_experience.design_token_drift_audit',
    environment: 'sandbox', datasets: [], judgedThreshold: '', lastVerb: 'approve_to_build', status: 'approved', kind: 'tool',
    toolsGranted: [], agentEnabled: false, ticketUrl: null }],
  registeredTools: () => ['design_token_drift_scan'],
  confirmedIds: async () => [],
  roleOf: async () => role,
  confirm: async () => { writes.push('confirm'); },
  grant: async () => { writes.push('grant'); return { unchanged: false }; },
  enable: async () => { writes.push('enable'); },
};

let who: any;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { (req as any).board = who; next(); });
app.use(grantReadyRoutes(async () => deps));

const EVIDENCE = { kind: 'Builder acceptance evidence reviewed', source: 'https://app.basecamp.com/x', observed_at: '2026-12-22', evaluated_by: 'ali@colaberry.com' };
const approver = { email: 'ali@colaberry.com', isApprover: true };

beforeEach(() => { writes.length = 0; role = 'super_admin'; who = approver; });

describe('grant-ready routes', () => {
  it('GET lists the ready request for an approver, with its evidence draft', async () => {
    const r = await request(app).get('/api/board/queue/grant-ready');
    expect(r.status).toBe(200);
    expect(r.body.items[0]).toMatchObject({ id: ID, toolName: 'design_token_drift_scan', steps: { confirmed: false, granted: false, enabled: false } });
  });
  it('a non-approver is refused on both routes and nothing is written', async () => {
    who = { email: 'mihret@example.com', isApprover: false };
    expect((await request(app).get('/api/board/queue/grant-ready')).status).toBe(403);
    expect((await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({ evidence: EVIDENCE })).status).toBe(403);
    expect(writes).toEqual([]);
  });
  it('an approver who is not a Super Admin is refused by name before any write', async () => {
    role = 'admin';
    const r = await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({ evidence: EVIDENCE });
    expect(r.status).toBe(403);
    expect(r.body.issues[0].rule).toBe('confirmer_not_super_admin');
    expect(writes).toEqual([]);
  });
  it('a bad id, missing evidence, or an extra key is 400 and writes nothing', async () => {
    expect((await request(app).post('/api/board/queue/grant-ready/not-a-uuid/complete').send({ evidence: EVIDENCE })).status).toBe(400);
    expect((await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({})).status).toBe(400);
    expect((await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({ evidence: { ...EVIDENCE, source: '' } })).status).toBe(400);
    expect((await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({ evidence: EVIDENCE, actor: 'someone@else' })).status).toBe(400);
    expect(writes).toEqual([]);
  });
  it('a Super Admin completes all three steps', async () => {
    const r = await request(app).post(`/api/board/queue/grant-ready/${ID}/complete`).send({ evidence: EVIDENCE });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: ID, confirmed: 'recorded', granted: 'recorded', enabled: 'recorded' });
    expect(writes).toEqual(['confirm', 'grant', 'enable']);
  });
});
