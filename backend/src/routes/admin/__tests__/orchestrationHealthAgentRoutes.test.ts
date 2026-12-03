/**
 * The read-only promise of the `orchestration_health` key, for the health-agent view
 * (change request 64c609ba: "Must never include: enable, disable, run now, or any edit").
 *
 * mgmtSectionGate classifies by PATH and ignores the method, so the guarantee has to live in
 * the router: this file asserts the router exposes exactly one GET and nothing else, that the
 * path is mapped to the viewing key (and ahead of the broad `program` row), and that the
 * response never carries agent configuration.
 */
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
jest.mock('../../../services/orchestration/healthAgentView', () => ({
  ...jest.requireActual('../../../services/orchestration/healthAgentView'),
  loadHealthAgentView: jest.fn(),
}));

import express from 'express';
import request from 'supertest';
import router, { HEALTH_AGENT_PATH } from '../orchestrationHealthAgentRoutes';
import { pathToSection } from '../../../middlewares/mgmtSectionGate';
import { loadHealthAgentView, REGISTRY_FIELDS } from '../../../services/orchestration/healthAgentView';

const mockLoad = loadHealthAgentView as jest.MockedFunction<typeof loadHealthAgentView>;

function app() {
  const a = express();
  a.use(router);
  return a;
}

describe('orchestration health-agent route', () => {
  afterEach(() => jest.resetAllMocks());

  it('exposes exactly one route, and it is a GET', () => {
    const layers = (router as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack
      .filter((l) => l.route);
    expect(layers).toHaveLength(1);
    expect(layers[0].route!.path).toBe(HEALTH_AGENT_PATH);
    expect(Object.keys(layers[0].route!.methods)).toEqual(['get']);
  });

  it('is classified as the read-only orchestration_health section, not program', () => {
    expect(pathToSection(HEALTH_AGENT_PATH)).toBe('orchestration_health');
  });

  it('returns the view (happy path)', async () => {
    mockLoad.mockResolvedValue({
      agent: { agent_name: 'OrchestrationHealthAgent' }, activity: [], recent_errors: [],
      latest_component_scores: {}, series: [],
      history: { window_hours: 24, snapshot_count: 0, expected_count: 288, latest_at: null, latest_age_minutes: null,
        is_fresh: false, current_status: null, status_since: null, status_since_is_window_start: false, gaps: [] },
    });
    const res = await request(app()).get(HEALTH_AGENT_PATH);
    expect(res.status).toBe(200);
    expect(res.body.agent.agent_name).toBe('OrchestrationHealthAgent');
  });

  it('refuses writes to the same path', async () => {
    for (const m of ['post', 'put', 'patch', 'delete'] as const) {
      const res = await request(app())[m](HEALTH_AGENT_PATH);
      expect(res.status).toBe(404);
    }
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('returns a classified 500 without the raw error when the load fails (failure path)', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoad.mockRejectedValue(new TypeError('connection reset: secret-host:5432'));
    const res = await request(app()).get(HEALTH_AGENT_PATH);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Could not load the Orchestration Health agent view.', error_class: 'TypeError' });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('never sends agent configuration in the registry row', () => {
    for (const f of ['config', 'system_prompt', 'tools_granted', 'abac_mode_override', 'scope']) {
      expect(REGISTRY_FIELDS as readonly string[]).not.toContain(f);
    }
  });
});
