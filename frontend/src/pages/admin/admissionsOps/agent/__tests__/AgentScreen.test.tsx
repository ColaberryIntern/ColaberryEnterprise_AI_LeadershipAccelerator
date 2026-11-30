import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import AgentScreen from '../AgentScreen';
import { GuideProvider } from '../guideContext';
import { getWorkspace, type Workspace } from '../../../../../services/admissionsOpsWorkspaceApi';
import { stopAgent, type ModeState } from '../../../../../services/admissionsOpsGuideApi';

jest.mock('../../../../../services/admissionsOpsWorkspaceApi', () => ({ getWorkspace: jest.fn() }));
jest.mock('../../../../../services/admissionsOpsGuideApi', () => ({ getMode: jest.fn(), stopAgent: jest.fn(), openGuideStream: () => () => undefined }));
jest.mock('../../../../../services/admissionsOpsApi', () => ({ postIntent: jest.fn(), newRequestId: () => 'req-test-0001' }));
const get = getWorkspace as unknown as jest.Mock;
const stop = stopAgent as unknown as jest.Mock;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2026-11-30T14:00:00.000Z';
const STEPS: Workspace['investigation'] = ['Match identity', 'Admissions', 'Academics', 'Direct payments', 'Contract', 'Funding', 'Support', 'Compliance', 'Reconcile', 'Deliver']
  .map((label, i) => ({ n: i + 1, label, state: i === 0 || i === 3 ? 'checked' : 'not_checked', systems: i === 0 ? ['app_colaberry'] : [], note: i === 4 ? 'Not read in this run (tfc)' : null }));
const W: Workspace = {
  library: [{ area: 'Financial', requests: [{ text: 'What has this student paid?', action: 'payments.reconcile', screen: 'payments', level: 2, available: true },
    { text: 'Prepare a refund', action: 'payments.refund', screen: 'payments', level: 5, available: false }] }],
  trail: [{ n: 1, at: AT, screen: 'payments', action: 'payments.open', label: 'Open Payments', intent: 'navigate', outcome: 'done', reason: null, mode: 'guide', records: 0 },
    { n: 2, at: AT, screen: 'support', action: 'support.draftReply', label: 'Draft a reply', intent: 'invoke', outcome: 'sent_to_approval', reason: null, mode: 'guide', records: 2 }],
  investigation: STEPS, today: [{ action: 'support.draftReply', label: 'Draft a reply', first_at: AT, n: 3, outcome: 'sent_to_approval' }],
  levels: [1, 2, 3, 4, 5].map((level) => ({ level, name: `Level ${level} name`, what: 'what' })), run_started: AT,
};
const mode = (m: Partial<ModeState> = {}): (() => Promise<ModeState>) => () => Promise.resolve({ mode: 'answer', run: 0, set_by: null, updated_at: null, enabled: true, may_raise: false, ...m });
let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.clearAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); get.mockResolvedValue(W); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async (load = mode()) => {
  await act(async () => { root.render(<MemoryRouter><GuideProvider open={() => () => undefined} load={load}><AgentScreen /></GuideProvider></MemoryRouter>); });
  await flush();
};
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('AO9.2 Ask AURA', () => {
  it('shows the library by area with levels; an unavailable request says so', async () => {
    await mount();
    const lib = q('workspace-library')?.textContent ?? '';
    expect(lib).toContain('Financial');
    expect(lib).toContain('What has this student paid? open (level 2)');
    expect(lib).toContain('Prepare a refund open (level 5) (not available yet)');
  });
  it('the last run is the trail from the log, with outcomes in words and records read', async () => {
    await mount();
    const items = [...(q('workspace-trail')?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/^Open Payments: Done/);
    expect(items[1]).toMatch(/^Draft a reply: Waiting in Approvals, 2 records read/);
  });
  it('the ten steps say checked only where the run read, and name what was not read', async () => {
    await mount();
    const steps = [...(q('workspace-steps')?.querySelectorAll('li') ?? [])];
    expect(steps).toHaveLength(10);
    expect(steps.filter((s) => s.getAttribute('data-state') === 'checked').map((s) => s.textContent)).toEqual(['Checked: Match identity', 'Checked: Direct payments']);
    expect(steps[4].textContent).toBe('Not checked: Contract (Not read in this run (tfc))');
    expect(q('workspace-today')?.textContent).toContain('Draft a reply (3)');
    expect(q('workspace-levels')?.querySelectorAll('li')).toHaveLength(5);
  });
  it('no run yet and nothing today: says so plainly', async () => {
    get.mockResolvedValue({ ...W, trail: [], today: [], run_started: null });
    await mount();
    expect(q('workspace-no-run')?.textContent).toContain('has not done anything for you yet');
    expect(q('workspace-none-today')?.textContent).toBe('Nothing yet today.');
  });
  it('in Guide mode Stop drops to Answer; a failed Stop says so', async () => {
    stop.mockResolvedValueOnce({ mode: 'answer', run: 2 });
    await mount(mode({ mode: 'guide' }));
    expect(q('workspace-mode')?.textContent).toContain('Guide');
    const btn = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Stop');
    await act(async () => { btn()!.click(); }); await flush();
    expect(q('workspace-stop-msg')?.textContent).toContain('You are in Answer mode');
    expect(btn()).toBeUndefined();
    root.unmount(); root = createRoot(host);
    stop.mockRejectedValueOnce(new Error('down'));
    await mount(mode({ mode: 'guide' }));
    await act(async () => { btn()!.click(); }); await flush();
    expect(q('workspace-stop-msg')?.textContent).toBe('Stop did not go through. Try again.');
  });
  it('off for everyone is shown; a failed load offers to try again', async () => {
    await mount(mode({ enabled: false }));
    expect(q('workspace-mode')?.textContent).toContain('off for everyone');
    root.unmount(); root = createRoot(host);
    get.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(W);
    await mount();
    expect(q('workspace-error')).not.toBeNull();
    await act(async () => { q('workspace-error')!.querySelector('button')!.click(); }); await flush();
    expect(q('ops-workspace')).not.toBeNull();
  });
});
