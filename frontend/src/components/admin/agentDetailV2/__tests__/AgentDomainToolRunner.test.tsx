/**
 * The Run button for a domain agent's tool (CC-20261203-q7dn). Properties a reader could get wrong:
 *   1. WHO RAN IT IS ALWAYS SAID, in words: "Person: <email>" or "Machine: <software>".
 *   2. A tool that cannot run yet says why, and its button is disabled.
 *   3. The health answer is laid out (status, score, on schedule or OVERDUE), not dumped as JSON.
 *   4. "No" needs a note, so a mismatch is never recorded without what was different.
 *   5. No built tools, or a 403, renders nothing: a permission boundary is not an error.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockList = jest.fn();
const mockRun = jest.fn();
const mockRuns = jest.fn();
const mockReview = jest.fn();
jest.mock('../../../../services/domainToolRunApi', () => ({
  listDomainTools: (...a: unknown[]) => mockList(...a),
  runDomainTool: (...a: unknown[]) => mockRun(...a),
  listDomainToolRuns: (...a: unknown[]) => mockRuns(...a),
  reviewDomainToolRun: (...a: unknown[]) => mockReview(...a),
}));
jest.mock('../../shell/trust', () => ({ timeAgo: () => 'just now' }));
// The batch panel has its own test; here it only matters which tools get one.
jest.mock('../ToolRunBatchPanel', () => ({ __esModule: true, default: ({ toolName }: { toolName: string }) => <div data-testid="batch">{toolName}</div> }));

// eslint-disable-next-line import/first
import AgentDomainToolRunner from '../AgentDomainToolRunner';

const TOOL = 'read_curriculum_health_snapshots';
const tool = (o = {}) => ({ tool_name: TOOL, description: 'Is the curriculum content healthy?', granted: true, agent_enabled: true, runnable: true, why_not: null, can_sign_off: true, sign_off_by: ['ali@colaberry.com', 'kes@colaberry.com'], ...o });
const health = (o: Record<string, unknown> = {}) => ({
  status: 'ok', checked_at: '2026-12-03T20:14:00Z',
  latest: { scanned_at: '2026-12-03T20:11:00Z', health_score: 72, status: 'degraded', component_scores: {}, findings: [{ severity: 'warning', category: 'agents', message: '2 agents missed their last run' }], findings_total: 1 },
  freshness: { age_minutes: 3, schedule_minutes: 5, stale_after_minutes: 10, overdue: false },
  last_status_change: { at: '2026-12-03T19:46:00Z', from: 'healthy', to: 'degraded' }, last_status_change_note: null,
  gaps: [], scans_examined: 20, note: null, judgment: 'These are facts from the scan.', ...o,
});
const run = (o: Record<string, unknown> = {}) => ({
  id: 'r1', tool_name: TOOL, run_by: { kind: 'human', identity: 'builder@example.com', label: 'Person: builder@example.com' },
  surface: 'agent_page_run_button', ok: true, duration_ms: 40, result: health(), created_at: '2026-12-03T20:14:00Z', review: null, recorded: true, ...o,
});

let root: Root; let host: HTMLDivElement;
async function mount() {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<AgentDomainToolRunner agentId="agent-1" />); });
}
const click = async (label: string) => {
  const b = Array.from(host.querySelectorAll('button')).find((x) => x.textContent === label) as HTMLButtonElement;
  await act(async () => { b.click(); });
};
beforeEach(() => { jest.clearAllMocks(); mockRuns.mockResolvedValue([]); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('runs the tool as the person and shows the health card with who ran it', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRun.mockResolvedValue(run());
  await mount();
  await click('Run');
  expect(mockRun).toHaveBeenCalledWith('agent-1', TOOL);
  const text = host.textContent ?? '';
  expect(text).toContain('Person: builder@example.com');
  expect(text).toContain('DEGRADED');
  expect(text).toContain('Score 72/100');
  expect(text).toContain('Scan is on schedule');
  expect(text).toContain('Status changed healthy → degraded');
  expect(host.querySelector('[data-runner="human"]')).not.toBeNull();
});

it('a machine run is labelled as a machine, distinct from a person', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue([
    run({ id: 'r2', run_by: { kind: 'machine', identity: 'agent_runtime:PlatformDomainAgent', label: '' } }),
    run({ id: 'r1' }),
  ]);
  await mount();
  expect(host.textContent).toContain('Machine: agent_runtime:PlatformDomainAgent');
  expect(host.querySelector('[data-runner="machine"]')).not.toBeNull();
  expect(host.querySelector('[data-runner="human"]')).not.toBeNull();
});

it('an overdue scan is called out as an alert', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue([run({ result: health({ freshness: { age_minutes: 47, schedule_minutes: 5, stale_after_minutes: 10, overdue: true } }) })]);
  await mount();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Overdue: the last scan was 47 min ago');
});

it('a tool that cannot run yet says why and its button is disabled', async () => {
  mockList.mockResolvedValue([tool({ runnable: false, why_not: 'Not granted yet: Ali or Kes grants it on the tool review console.' })]);
  await mount();
  const b = Array.from(host.querySelectorAll('button')).find((x) => x.textContent === 'Run') as HTMLButtonElement;
  expect(b.disabled).toBe(true);
  expect(host.textContent).toContain('Not granted yet');
});

it('Yes records a match; No stays disabled until a note says what was different', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue([run()]);
  mockReview.mockResolvedValue(run({ review: { verdict: 'matches', note: null, by: 'builder@example.com', at: '2026-12-03T20:15:00Z' } }));
  await mount();
  const no = Array.from(host.querySelectorAll('button')).find((x) => x.textContent === 'No') as HTMLButtonElement;
  expect(no.disabled).toBe(true);
  await click('Yes');
  expect(mockReview).toHaveBeenCalledWith('agent-1', 'r1', 'matches', undefined);
  expect(host.textContent).toContain('Signed off by builder@example.com: matches the Health tab');
});

it('someone who is not an approver sees who the run is waiting for, and no Yes / No', async () => {
  mockList.mockResolvedValue([tool({ can_sign_off: false })]);
  mockRuns.mockResolvedValue([run(), run({ id: 'r0', review: { verdict: 'matches', note: null, by: 'kes@colaberry.com', at: '2026-12-03T20:15:00Z' } })]);
  await mount();
  expect(host.querySelector('[data-testid="awaiting-sign-off"]')?.textContent).toBe('Waiting for sign-off from Ali or Kes.');
  const labels = Array.from(host.querySelectorAll('button')).map((b) => b.textContent);
  expect(labels).not.toContain('Yes');
  expect(labels).not.toContain('No');
  expect(host.textContent).toContain('signed off by kes@colaberry.com');
});

// ── Earlier runs can be signed off too (BC 10628052703) ─────────────────────────────────────
// Before this, only the newest run had Yes / No, so a builder's earlier evidence runs could never
// be signed, and running the tool again to reach the buttons signed the WRONG run.
const earlierRuns = () => [
  run({ id: 'r-new', created_at: '2026-12-22T19:25:00Z' }),
  run({ id: 'r-dec21', created_at: '2026-12-21T14:40:00Z', run_by: { kind: 'human', identity: 'qninying@gmail.com', label: '' } }),
  run({ id: 'r-signed', created_at: '2026-12-17T14:26:00Z', review: { verdict: 'matches', note: null, by: 'kes@colaberry.com', at: '2026-12-17T15:00:00Z' } }),
];
const rowOf = (id: string) => Array.from(host.querySelectorAll('[data-testid="earlier-run"]'))
  .find((li) => li.textContent?.includes(id === 'r-dec21' ? 'qninying@gmail.com' : 'kes@colaberry.com')) as HTMLElement;
const clickIn = async (el: HTMLElement, label: string) => {
  const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent === label) as HTMLButtonElement;
  await act(async () => { b.click(); });
};

it('an approver can open an EARLIER run, see its answer, and sign off that run, not the newest', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue(earlierRuns());
  mockReview.mockResolvedValue(run({ id: 'r-dec21', created_at: '2026-12-21T14:40:00Z', run_by: { kind: 'human', identity: 'qninying@gmail.com', label: '' }, review: { verdict: 'matches', note: null, by: 'ali@colaberry.com', at: '2026-12-22T19:30:00Z' } }));
  await mount();
  const row = rowOf('r-dec21');
  expect(row.textContent).toContain('awaiting sign-off');
  expect(row.querySelector('[data-testid="earlier-run-review"]')).toBeNull();
  await clickIn(row, 'Review and sign off');
  const panel = row.querySelector('[data-testid="earlier-run-review"]') as HTMLElement;
  expect(panel.querySelector('[data-testid="health-card"]')).not.toBeNull();
  await clickIn(panel, 'Yes');
  expect(mockReview).toHaveBeenCalledWith('agent-1', 'r-dec21', 'matches', undefined);
  expect(mockReview).toHaveBeenCalledTimes(1);
  expect(rowOf('r-dec21').textContent).toContain('✓ signed off by ali@colaberry.com');
  expect(rowOf('r-dec21').querySelector('[data-testid="earlier-run-review"]')).toBeNull();
});

it('an already signed earlier run offers no sign-off button', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue(earlierRuns());
  await mount();
  const labels = Array.from(rowOf('r-signed').querySelectorAll('button')).map((b) => b.textContent);
  expect(labels).not.toContain('Review and sign off');
});

it('someone who is not an approver gets no sign-off button on earlier runs either', async () => {
  mockList.mockResolvedValue([tool({ can_sign_off: false })]);
  mockRuns.mockResolvedValue(earlierRuns());
  await mount();
  const labels = Array.from(host.querySelectorAll('button')).map((b) => b.textContent);
  expect(labels).not.toContain('Review and sign off');
  expect(rowOf('r-dec21').textContent).toContain('awaiting sign-off');
});

it('a refused sign-off on an earlier run shows why and keeps the panel open, unsigned', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue(earlierRuns());
  mockReview.mockRejectedValue({ response: { data: { error: 'Only ali@colaberry.com or kes@colaberry.com can sign off a run.' } } });
  await mount();
  const row = rowOf('r-dec21');
  await clickIn(row, 'Review and sign off');
  await clickIn(row.querySelector('[data-testid="earlier-run-review"]') as HTMLElement, 'Yes');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Only ali@colaberry.com or kes@colaberry.com');
  expect(rowOf('r-dec21').querySelector('[data-testid="earlier-run-review"]')).not.toBeNull();
  expect(rowOf('r-dec21').textContent).toContain('awaiting sign-off');
});

it('only one earlier run is open at a time, and Close shuts it', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRuns.mockResolvedValue([...earlierRuns(), run({ id: 'r-dec17', created_at: '2026-12-17T14:27:00Z', run_by: { kind: 'human', identity: 'other@example.com', label: '' } })]);
  await mount();
  await clickIn(rowOf('r-dec21'), 'Review and sign off');
  const other = Array.from(host.querySelectorAll('[data-testid="earlier-run"]')).find((li) => li.textContent?.includes('other@example.com')) as HTMLElement;
  await clickIn(other, 'Review and sign off');
  expect(host.querySelectorAll('[data-testid="earlier-run-review"]').length).toBe(1);
  expect(rowOf('r-dec21').querySelector('[data-testid="earlier-run-review"]')).toBeNull();
  await clickIn(other, 'Close');
  expect(host.querySelectorAll('[data-testid="earlier-run-review"]').length).toBe(0);
});

it('renders nothing for an agent with no built tools, or when the caller may not see them', async () => {
  mockList.mockResolvedValue([]);
  await mount();
  expect(host.innerHTML).toBe('');
  act(() => root.unmount()); host.remove();
  mockList.mockRejectedValue({ response: { status: 403 } });
  await mount();
  expect(host.innerHTML).toBe('');
});

it('a failed run shows the reason, not a blank', async () => {
  mockList.mockResolvedValue([tool()]);
  mockRun.mockRejectedValue({ response: { data: { error: 'The agent is switched off, so its tools cannot run.' } } });
  await mount();
  await click('Run');
  expect(host.textContent).toContain('The agent is switched off');
});

// ── read_timer_registry_entry (CC-20261210-b9e0): a tool with a required input ──────────────
const TIMER_TOOL = 'read_timer_registry_entry';

it('only the timer tool offers a batch', async () => {
  mockList.mockResolvedValue([tool(), tool({ tool_name: TIMER_TOOL, required_inputs: ['timer'] })]);
  await mount();
  expect(Array.from(host.querySelectorAll('[data-testid="batch"]')).map((x) => x.textContent)).toEqual([TIMER_TOOL]);
});
const timerRecord = (o: Record<string, unknown> = {}) => ({
  status: 'ok', checked_at: '2026-12-10T18:00:00Z', timer_name: 'WeeklyStrategicBriefing', agent_name: 'WeeklyStrategicBriefing',
  registry_schedule: '45 6 * * 1', enabled: true, trigger_type: 'cron', override_schedule: '45 7 * * 1', override_enabled: true,
  schedules_differ: true, read_rows: { ai_agents_id: 'a-1', cron_schedule_configs_id: 'c-1' }, note: null, judgment: 'x', ...o,
});
const typeInto = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
};

it('a tool that needs a timer asks for it, keeps Run disabled until it is typed, and sends it', async () => {
  mockList.mockResolvedValue([tool({ tool_name: TIMER_TOOL, required_inputs: ['timer'] })]);
  mockRun.mockResolvedValue(run({ tool_name: TIMER_TOOL, result: timerRecord() }));
  await mount();
  const button = Array.from(host.querySelectorAll('button')).find((x) => x.textContent === 'Run') as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  await typeInto(host.querySelector(`input[aria-label="${TIMER_TOOL} timer"]`) as HTMLInputElement, '  WeeklyStrategicBriefing ');
  expect(button.disabled).toBe(false);
  await click('Run');
  expect(mockRun).toHaveBeenCalledWith('agent-1', TIMER_TOOL, { timer: 'WeeklyStrategicBriefing' });
  const card = host.querySelector('[data-testid="timer-card"]')!;
  expect(card.textContent).toContain('Schedules differ');
  expect(card.textContent).toContain('45 7 * * 1');
  expect(card.textContent).toContain('45 6 * * 1');
  expect(card.textContent).toContain('c-1');
});

it('a timer with no override shows "none" and no "differ" warning', async () => {
  mockList.mockResolvedValue([tool({ tool_name: TIMER_TOOL, required_inputs: ['timer'] })]);
  mockRun.mockResolvedValue(run({ tool_name: TIMER_TOOL, result: timerRecord({ override_schedule: 'none', override_enabled: null, schedules_differ: false, read_rows: { ai_agents_id: 'a-1', cron_schedule_configs_id: null } }) }));
  await mount();
  await typeInto(host.querySelector('input') as HTMLInputElement, 'DaraPresenceHeartbeat');
  await click('Run');
  const card = host.querySelector('[data-testid="timer-card"]')!;
  expect(card.textContent).not.toContain('Schedules differ');
  expect(card.textContent).toContain('none');
});

it('says when the override is filed under the scheduler\'s name (BC 10598552130)', async () => {
  mockList.mockResolvedValue([tool({ tool_name: TIMER_TOOL, required_inputs: ['timer'] })]);
  mockRun.mockResolvedValue(run({ tool_name: TIMER_TOOL, result: timerRecord({ timer_name: 'AdmissionsAssistantAgent', agent_name: 'AdmissionsAssistantAgent', override_filed_as: 'AdmissionsAssistant' }) }));
  await mount();
  await typeInto(host.querySelector('input') as HTMLInputElement, 'AdmissionsAssistantAgent');
  await click('Run');
  expect(host.querySelector('[data-testid="timer-card"]')!.textContent).toContain("AdmissionsAssistant (the scheduler's name)");
});
