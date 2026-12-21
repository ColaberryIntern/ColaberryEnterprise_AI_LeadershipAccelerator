/** Run a domain agent's tool from its page (CC-20261203-q7dn): who may, and person vs machine. */
let mockWho: { email: string; role: string } | null = null;
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (req: any, res: any, next: any) => {
    if (!mockWho) { res.status(401).json({ error: 'no' }); return; }
    req.admin = { id: 'a', ...mockWho }; next();
  },
}));
const mockManager = jest.fn();
jest.mock('../../../middlewares/agentManagerAuthMiddleware', () => ({
  requireAgentManagerOrAdmin: () => (req: any, res: any, next: any) => mockManager(req, res, next),
}));
jest.mock('../../../middlewares/authFailureLog', () => ({ logAuthFailure: jest.fn() }));
const mockIsBuilder = jest.fn();
jest.mock('../../../services/agentDomain/domainBuilderAgentAccess', () => ({
  isVerifiedDomainBuilderOfAgent: (...a: unknown[]) => mockIsBuilder(...a),
}));
const mockRun = jest.fn();
const mockList = jest.fn();
const mockReview = jest.fn();
const mockTools = jest.fn();
import express from 'express';
import request from 'supertest';

// The service's error class is used for real; its database-touching functions are replaced.
jest.mock('../../../services/agentDomain/domainToolRunService', () => {
  class DomainToolRunError extends Error { constructor(readonly errorClass: string, m: string) { super(m); } }
  return {
    DomainToolRunError,
    runDomainTool: (...a: unknown[]) => mockRun(...a),
    listDomainToolRuns: (...a: unknown[]) => mockList(...a),
    reviewDomainToolRun: (...a: unknown[]) => mockReview(...a),
    domainToolsFor: (...a: unknown[]) => mockTools(...a),
  };
});
// eslint-disable-next-line import/first
import routes from '../domainToolRunRoutes';
// eslint-disable-next-line import/first
import { DomainToolRunError } from '../../../services/agentDomain/domainToolRunService';

const AGENT = '6283ca70-bb55-40d3-847e-cb164ee03157';
const RUN = '11111111-1111-4111-8111-111111111111';
const BASE = `/api/admin/agents/${AGENT}/domain-tools`;
const app = () => { const a = express(); a.use(express.json()); a.use(routes); return a; };

beforeEach(() => {
  jest.clearAllMocks();
  mockWho = { email: 'builder@example.com', role: 'admin' };
  mockIsBuilder.mockResolvedValue(true);
  mockManager.mockImplementation((_req: any, res: any) => res.status(403).json({ error: 'This agent is not in your reporting chain.' }));
  mockRun.mockResolvedValue({ id: RUN, run_by: { kind: 'human', identity: 'builder@example.com', label: 'Person: builder@example.com' } });
});

describe('who may run it', () => {
  it('the verified builder may run it, and it is recorded as THEM, a human', async () => {
    const r = await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({ args: { limit: 5 } });
    expect(r.status).toBe(201);
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({
      agentId: AGENT, toolName: 'read_curriculum_health_snapshots', args: { limit: 5 },
      runBy: { kind: 'human', identity: 'builder@example.com' }, surface: 'agent_page_run_button',
    }));
  });

  it('a person cannot record a run as a machine: any runner in the body is refused, not used', async () => {
    const r = await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({ run_by: { kind: 'machine', identity: 'agent_runtime:X' } });
    expect(r.status).toBe(400);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('a super admin passes without the builder lookup', async () => {
    mockWho = { email: 'ali@example.com', role: 'super_admin' };
    expect((await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({})).status).toBe(201);
    expect(mockIsBuilder).not.toHaveBeenCalled();
  });

  it('anyone else falls through to the manager gate, which refuses an unrelated admin', async () => {
    mockIsBuilder.mockResolvedValue(false);
    const r = await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({});
    expect(r.status).toBe(403);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('a builder lookup that throws fails closed to the manager gate', async () => {
    mockIsBuilder.mockRejectedValue(new Error('db'));
    expect((await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({})).status).toBe(403);
  });

  it('signed out is 401', async () => {
    mockWho = null;
    expect((await request(app()).get(BASE)).status).toBe(401);
  });
});

describe('inputs and refusals', () => {
  it('a timer name is passed through to the tool, trimmed (CC-20261210-b9e0)', async () => {
    const r = await request(app()).post(`${BASE}/read_timer_registry_entry/runs`).send({ args: { timer: ' WeeklyStrategicBriefing ' } });
    expect(r.status).toBe(201);
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'read_timer_registry_entry', args: { timer: 'WeeklyStrategicBriefing' } }));
  });

  it('read_run_failure\'s source and failure_id are passed through, trimmed (CC-20261221-wbaz)', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const r = await request(app()).post(`${BASE}/read_run_failure/runs`).send({ args: { source: 'dead_letter', failure_id: ` ${id} ` } });
    expect(r.status).toBe(201);
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'read_run_failure', args: { source: 'dead_letter', failure_id: id } }));
  });

  it('read_timer_run_history takes the same timer as task 1 (CC-20261221-wbaz)', async () => {
    const r = await request(app()).post(`${BASE}/read_timer_run_history/runs`).send({ args: { timer: 'AICOOStrategicCycle' } });
    expect(r.status).toBe(201);
    expect(mockRun).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'read_timer_run_history', args: { timer: 'AICOOStrategicCycle' } }));
  });

  it.each([
    ['a bad agent id', `/api/admin/agents/not-a-uuid/domain-tools/read_curriculum_health_snapshots/runs`, {}],
    ['a bad tool name', `${BASE}/Robert'); DROP/runs`, {}],
    ['a limit out of range', `${BASE}/read_curriculum_health_snapshots/runs`, { args: { limit: 1000 } }],
    ['an unknown arg', `${BASE}/read_curriculum_health_snapshots/runs`, { args: { sql: 'x' } }],
    // read_timer_registry_entry's timer (CC-20261210-b9e0): same shape the tool itself accepts.
    ['an empty timer', `${BASE}/read_timer_registry_entry/runs`, { args: { timer: '  ' } }],
    ['a timer with SQL in it', `${BASE}/read_timer_registry_entry/runs`, { args: { timer: "x'; DROP TABLE ai_agents;--" } }],
    ['a timer over 100 characters', `${BASE}/read_timer_registry_entry/runs`, { args: { timer: 'x'.repeat(101) } }],
    ['a timer that is not a string', `${BASE}/read_timer_registry_entry/runs`, { args: { timer: 7 } }],
    // read_run_failure's inputs (CC-20261221-wbaz): one of the Failures tab's three sources, and a UUID.
    ['an unknown failure source', `${BASE}/read_run_failure/runs`, { args: { source: 'ai_events', failure_id: '11111111-2222-4333-8444-555555555555' } }],
    ['a failure_id that is not a UUID', `${BASE}/read_run_failure/runs`, { args: { source: 'agent_run', failure_id: "1' OR '1'='1" } }],
  ])('%s is a 400', async (_l, url, body) => {
    mockWho = { email: 'ali@example.com', role: 'super_admin' };
    expect((await request(app()).post(url).send(body)).status).toBe(400);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it.each([['ToolNotGranted', 409], ['AgentDisabled', 409], ['ToolNotRegistered', 404], ['AgentNotFound', 404]])('%s -> %i with its class', async (cls, status) => {
    mockRun.mockRejectedValue(new (DomainToolRunError as any)(cls, 'why'));
    const r = await request(app()).post(`${BASE}/read_curriculum_health_snapshots/runs`).send({});
    expect(r.status).toBe(status);
    expect(r.body).toEqual({ error: 'why', error_class: cls });
  });

  it('a missing run table is a 503, and an unexpected error never leaks its message', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockList.mockRejectedValue(new Error('relation "agent_domain_tool_runs" does not exist'));
    expect((await request(app()).get(`${BASE}/read_curriculum_health_snapshots/runs`)).status).toBe(503);
    mockList.mockRejectedValue(new Error('secret connection string'));
    const r = await request(app()).get(`${BASE}/read_curriculum_health_snapshots/runs`);
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain('secret');
    warn.mockRestore();
  });
});

describe('review', () => {
  it('records the signed-in person as the reviewer; the body cannot name one', async () => {
    mockReview.mockResolvedValue({ id: RUN });
    const ok = await request(app()).post(`${BASE}/runs/${RUN}/review`).send({ verdict: 'matches', note: 'same as the tab' });
    expect(ok.status).toBe(200);
    expect(mockReview).toHaveBeenCalledWith({ agentId: AGENT, runId: RUN, verdict: 'matches', note: 'same as the tab', reviewer: 'builder@example.com' });
    expect((await request(app()).post(`${BASE}/runs/${RUN}/review`).send({ verdict: 'matches', reviewer: 'kes@example.com' })).status).toBe(400);
    expect((await request(app()).post(`${BASE}/runs/${RUN}/review`).send({ verdict: 'maybe' })).status).toBe(400);
  });

  it('a person who is not an approver gets 403 NotApprover, with the reason', async () => {
    mockReview.mockRejectedValue(new (DomainToolRunError as any)('NotApprover', 'Only ali@colaberry.com or kes@colaberry.com can sign off a run.'));
    const r = await request(app()).post(`${BASE}/runs/${RUN}/review`).send({ verdict: 'matches' });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ error: 'Only ali@colaberry.com or kes@colaberry.com can sign off a run.', error_class: 'NotApprover' });
  });

  it('the tools list is asked for as the signed-in person, so it can say whether they may sign off', async () => {
    mockTools.mockResolvedValue([]);
    expect((await request(app()).get(BASE)).status).toBe(200);
    expect(mockTools).toHaveBeenCalledWith(AGENT, 'builder@example.com');
  });
});

describe('roster', () => {
  it('the tool-runner gate is on exactly these four routes', () => {
    // A builder may POST here and nowhere else through this gate. A fifth route is a decision.
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'domainToolRunRoutes.ts'), 'utf8') as string;
    const uses = [...src.matchAll(/router\.(get|post)\('([^']+)', requireAgentToolRunner\(\)/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`);
    expect(uses).toEqual([
      'GET /api/admin/agents/:id/domain-tools',
      'POST /api/admin/agents/:id/domain-tools/:tool/runs',
      'GET /api/admin/agents/:id/domain-tools/:tool/runs',
      'POST /api/admin/agents/:id/domain-tools/runs/:runId/review',
    ]);
  });
});
