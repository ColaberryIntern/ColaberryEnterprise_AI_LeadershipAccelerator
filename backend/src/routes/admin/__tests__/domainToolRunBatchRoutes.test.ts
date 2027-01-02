/** The batch routes (change request 65be66d8): the same gate as single runs, and nothing taken from the body. */
let mockWho: { email: string; role: string } | null = null;
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (req: any, res: any, next: any) => {
    if (!mockWho) { res.status(401).json({ error: 'no' }); return; }
    req.admin = { id: 'a', ...mockWho }; next();
  },
}));
jest.mock('../../../middlewares/agentManagerAuthMiddleware', () => ({
  requireAgentManagerOrAdmin: () => (_req: any, res: any) => res.status(403).json({ error: 'not yours' }),
}));
jest.mock('../../../middlewares/authFailureLog', () => ({ logAuthFailure: jest.fn() }));
const mockIsBuilder = jest.fn();
jest.mock('../../../services/agentDomain/domainBuilderAgentAccess', () => ({ isVerifiedDomainBuilderOfAgent: (...a: unknown[]) => mockIsBuilder(...a) }));
jest.mock('../../../services/agentDomain/domainToolRunService', () => {
  class DomainToolRunError extends Error { constructor(readonly errorClass: string, m: string) { super(m); } }
  return { DomainToolRunError };
});
const mockStart = jest.fn(); const mockList = jest.fn(); const mockGet = jest.fn(); const mockReview = jest.fn();
jest.mock('../../../services/agentDomain/toolRunBatchService', () => ({
  startToolRunBatch: (...a: unknown[]) => mockStart(...a), listToolRunBatches: (...a: unknown[]) => mockList(...a),
  getToolRunBatch: (...a: unknown[]) => mockGet(...a), reviewToolRunBatch: (...a: unknown[]) => mockReview(...a),
}));
import express from 'express';
import request from 'supertest';
import routes from '../domainToolRunBatchRoutes';
import { DomainToolRunError } from '../../../services/agentDomain/domainToolRunService';

const AGENT = '6283ca70-bb55-40d3-847e-cb164ee03157';
const BATCH = '11111111-1111-4111-8111-111111111111';
const BASE = `/api/admin/agents/${AGENT}/domain-tools`;
const START = `${BASE}/read_timer_registry_entry/batches`;
const app = () => { const a = express(); a.use(express.json()); a.use(routes); return a; };

beforeEach(() => {
  jest.resetAllMocks();
  mockWho = { email: 'builder@example.com', role: 'admin' };
  mockIsBuilder.mockResolvedValue(true);
  mockStart.mockResolvedValue({ batch: { id: BATCH }, started: true });
});

it('the builder asks for a batch: 202, recorded as asked for by them; 200 when one is already running', async () => {
  expect((await request(app()).post(START).send({})).status).toBe(202);
  expect(mockStart).toHaveBeenCalledWith({ agentId: AGENT, toolName: 'read_timer_registry_entry', startedBy: 'builder@example.com' });
  mockStart.mockResolvedValue({ batch: { id: BATCH }, started: false });
  expect((await request(app()).post(START).send({})).status).toBe(200);
});

it.each([['started_by', { started_by: 'kes@example.com' }], ['timers', { timers: ['One'] }], ['commit', { source_commit: 'x' }]])('refuses %s in the body', async (_l, body) => {
  expect((await request(app()).post(START).send(body)).status).toBe(400);
  expect(mockStart).not.toHaveBeenCalled();
});

it.each<['get' | 'post', string]>([['post', START], ['get', START], ['get', `${BASE}/batches/${BATCH}`], ['post', `${BASE}/batches/${BATCH}/review`]])('%s %s: 401 signed out, 403 for an unrelated admin', async (method, url) => {
  mockWho = null;
  expect((await request(app())[method](url)).status).toBe(401);
  mockWho = { email: 'other@example.com', role: 'admin' }; mockIsBuilder.mockResolvedValue(false);
  expect((await request(app())[method](url)).status).toBe(403);
  for (const m of [mockStart, mockList, mockGet, mockReview]) expect(m).not.toHaveBeenCalled();
});

it('the sign-off is made as the signed-in person, and a builder who is not an approver gets 403', async () => {
  mockReview.mockResolvedValue({ id: BATCH });
  const url = `${BASE}/batches/${BATCH}/review`;
  expect((await request(app()).post(url).send({ verdict: 'matches' })).status).toBe(200);
  expect(mockReview).toHaveBeenCalledWith({ agentId: AGENT, batchId: BATCH, verdict: 'matches', note: undefined, reviewer: 'builder@example.com' });
  mockReview.mockRejectedValue(new (DomainToolRunError as any)('NotApprover', 'Only ali or kes'));
  expect((await request(app()).post(url).send({ verdict: 'matches' })).status).toBe(403);
  expect((await request(app()).post(url).send({ verdict: 'maybe' })).status).toBe(400);
});

it('reads one batch, 404s an unknown one, 400s a bad id, and hides a raw database error', async () => {
  mockGet.mockResolvedValueOnce({ id: BATCH });
  expect((await request(app()).get(`${BASE}/batches/${BATCH}`)).body).toEqual({ batch: { id: BATCH } });
  mockGet.mockRejectedValueOnce(new (DomainToolRunError as any)('BatchNotFound', 'No such batch'));
  expect((await request(app()).get(`${BASE}/batches/${BATCH}`)).status).toBe(404);
  expect((await request(app()).get(`${BASE}/batches/nope`)).status).toBe(400);
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockGet.mockRejectedValueOnce(new Error('relation "agent_domain_tool_run_batches" does not exist'));
  const r = await request(app()).get(`${BASE}/batches/${BATCH}`);
  expect([r.status, r.body.error]).toEqual([503, 'Tool runs are not available yet.']);
  warn.mockRestore();
});

it('the tool-runner gate is on exactly these four batch routes', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'domainToolRunBatchRoutes.ts'), 'utf8') as string;
  const all = [...src.matchAll(/router\.(get|post|put|patch|delete)\(/g)];
  const gated = [...src.matchAll(/router\.(get|post)\('([^']+)', requireAgentToolRunner\(\)/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
  expect(all).toHaveLength(gated.length);
  expect(gated).toEqual([
    'POST /api/admin/agents/:id/domain-tools/:tool/batches',
    'GET /api/admin/agents/:id/domain-tools/:tool/batches',
    'GET /api/admin/agents/:id/domain-tools/batches/:batchId',
    'POST /api/admin/agents/:id/domain-tools/batches/:batchId/review',
  ]);
});
