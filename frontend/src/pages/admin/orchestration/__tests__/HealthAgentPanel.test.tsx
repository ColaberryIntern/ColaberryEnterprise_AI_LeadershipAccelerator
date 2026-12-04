import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import HealthAgentPanel, { HealthAgentPanelView, type HealthAgentViewData } from '../HealthAgentPanel';
import api from '../../../../utils/api';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
const mockApi = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'delete', jest.Mock>;

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: HealthAgentViewData = {
  agent: { agent_name: 'OrchestrationHealthAgent', status: 'idle', enabled: true, schedule: '*/5 * * * *', run_count: 75278, error_count: 292, last_error: 'Operation timeout' },
  activity: [{ id: 'a1', action: '2 action(s): finding_warning', result: 'success', duration_ms: 40, created_at: '2026-12-03T20:25:00.000Z' }],
  recent_errors: [],
  latest_component_scores: { curriculum: 100, prompts: 80 },
  history: {
    window_hours: 24, snapshot_count: 287, expected_count: 288, latest_at: '2026-12-03T20:25:00.000Z', latest_age_minutes: 2,
    is_fresh: true, current_status: 'critical', status_since: '2026-12-02T20:30:00.000Z', status_since_is_window_start: true, gaps: [],
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); jest.resetAllMocks(); });

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('HealthAgentPanel (read-only)', () => {
  it('answers the three step-2 questions and shows the registry row and log', () => {
    act(() => root.render(<HealthAgentPanelView data={base} />));
    const t = host.textContent || '';
    expect(t).toContain('Is the latest snapshot under 5 minutes old?');
    expect(t).toContain('No gaps');
    expect(t).toContain('unchanged for at least 24 hours');
    expect(t).toContain('OrchestrationHealthAgent');
    expect(t).toContain('Operation timeout');
    expect(t).toContain('2 action(s): finding_warning');
    expect(t).toContain('curriculum');
  });

  it('lists each gap and flags a stale snapshot', () => {
    const data = { ...base, history: { ...base.history, is_fresh: false, latest_age_minutes: 35,
      gaps: [{ from: '2026-12-03T10:00:00.000Z', to: '2026-12-03T10:40:00.000Z', minutes: 40 }] } };
    act(() => root.render(<HealthAgentPanelView data={data} />));
    expect(host.textContent).toContain('1 gap');
    expect(host.querySelector('[data-testid="gap-list"]')?.textContent).toContain('40 min with no snapshot');
    expect(host.textContent).toContain('35 min old');
  });

  it('renders empty states without crashing (boundary)', () => {
    act(() => root.render(<HealthAgentPanelView data={{ agent: null, activity: [], recent_errors: [], latest_component_scores: {},
      history: { ...base.history, snapshot_count: 0, latest_at: null, latest_age_minutes: null, is_fresh: false, current_status: null, status_since: null } }} />));
    expect(host.textContent).toContain('The agent is not in the registry.');
    expect(host.textContent).toContain('No snapshot in the last 24 hours');
  });

  it('only ever reads: one GET, and Refresh is the only button', async () => {
    mockApi.get.mockResolvedValue({ data: base });
    act(() => root.render(<HealthAgentPanel />));
    await flush();
    expect(host.querySelector('[data-testid="health-agent-panel"]')).not.toBeNull();
    expect(mockApi.get).toHaveBeenCalledWith('/api/admin/orchestration/health-agent');
    for (const m of ['post', 'put', 'patch', 'delete'] as const) expect(mockApi[m]).not.toHaveBeenCalled();
    expect(Array.from(host.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Refresh']);
  });

  it('shows a plain error when the load fails (failure path)', async () => {
    mockApi.get.mockRejectedValue(new Error('500'));
    act(() => root.render(<HealthAgentPanel />));
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not load the Orchestration Health agent view.');
  });
});
