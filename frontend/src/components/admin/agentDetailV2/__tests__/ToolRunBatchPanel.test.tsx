/** The batch panel (change request 65be66d8): the agent runs them all, an approver signs once. */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockStart = jest.fn(); const mockList = jest.fn(); const mockGet = jest.fn(); const mockReview = jest.fn();
jest.mock('../../../../services/toolRunBatchApi', () => ({
  startToolRunBatch: (...a: unknown[]) => mockStart(...a), listToolRunBatches: (...a: unknown[]) => mockList(...a),
  getToolRunBatch: (...a: unknown[]) => mockGet(...a), reviewToolRunBatch: (...a: unknown[]) => mockReview(...a),
}));

// eslint-disable-next-line import/first
import ToolRunBatchPanel from '../ToolRunBatchPanel';

const answer = (timer: string, verdict = 'watched') => ({
  timer, ref: `${timer}.ts:1`, source: 'named_site', verdict, reason: 'r', says: `says ${timer}`, row: timer, limits: [`limit ${timer}`], run_id: 'r', read_at: 'x',
  schedule: { runs_on: 'x', code_default: 'x', registry: 'x', override: null, says: 'runs hourly' },
});
const report = (o = {}) => ({
  counts: { timers: 2, look_ups: 2, registry: 0, named_site: 2, unnamed_site: 0 }, totals: { watched: 1, not_watched: 1, cannot_tell: 0 }, failed_reads: [],
  sites: { ellis: { sites: 150, unwatched: 95 }, page_now: { sites: 150, unwatched: 95 }, page_baseline: { date: '2026-12-08', sites: 134, unwatched: 91 } },
  answers: [answer('Alpha'), answer('Bravo', 'not_watched')], ...o,
});
const batch = (o = {}) => ({
  id: 'b1', tool_name: 't', task_id: 'x', source_commit: 'abcdef1234567', status: 'complete', started_by: 'builder@example.com', planned_runs: 206, runs_done: 206,
  failure_class: null, created_at: '2026-12-29T20:00:00Z', finished_at: null, review: null, can_sign_off: true, sign_off_by: ['ali@example.com', 'kes@example.com'], report: report(), ...o,
});

let root: Root; let host: HTMLDivElement;
const mount = async (runnable = true) => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<ToolRunBatchPanel agentId="agent-1" toolName="t" runnable={runnable} />); });
};
const button = (text: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
const click = (text: string) => act(async () => { button(text).click(); });
const type = (label: string, value: string) => act(async () => {
  const el = host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
beforeEach(() => { jest.resetAllMocks(); mockList.mockResolvedValue([batch()]); mockGet.mockResolvedValue(batch()); });
afterEach(() => { jest.useRealTimers(); act(() => root.unmount()); host.remove(); });

it('starts a batch, follows it while it runs, and shows the report when it is done', async () => {
  jest.useFakeTimers();
  mockList.mockResolvedValue([]);
  mockStart.mockResolvedValue(batch({ status: 'running', runs_done: 0, report: undefined }));
  await mount();
  await click('Have the agent run them all');
  expect(mockStart).toHaveBeenCalledWith('agent-1', 't');
  expect(host.textContent).toContain('0 of 206 runs done');
  expect(button('Agent is running…').disabled).toBe(true);
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(host.textContent).toContain('2 timers: 1 watched, 1 not watched, 0 cannot tell');
  expect(host.textContent).toContain('134 and 91 on 2026-12-08');
  expect(host.textContent).toContain('commit abcdef123');
});

it('an approver finds a timer, then signs the whole batch once', async () => {
  await mount();
  await type('Find a timer', 'brav');
  const rows = host.querySelectorAll('[data-testid="timer-answer"]');
  expect(rows).toHaveLength(1);
  expect(rows[0].textContent).toContain('Not watched');
  expect(rows[0].textContent).toContain('limit Bravo');
  mockReview.mockResolvedValue(batch({ review: { verdict: 'matches', note: null, by: 'kes@example.com', at: '2026-12-29T21:00:00Z' } }));
  await click('Yes, sign off the batch');
  expect(mockReview).toHaveBeenCalledWith('agent-1', 'b1', 'matches', undefined);
  expect(host.textContent).toContain('signed off by kes@example.com');
  expect(button('Yes, sign off the batch')).toBeUndefined();
});

it('No needs a note saying what is wrong', async () => {
  await mount();
  expect(button('No').disabled).toBe(true);
  await type('Sign-off note', 'Alpha is wrong');
  mockReview.mockResolvedValue(batch());
  await click('No');
  expect(mockReview).toHaveBeenCalledWith('agent-1', 'b1', 'does_not_match', 'Alpha is wrong');
});

it('anyone else sees who it is waiting for and gets no buttons', async () => {
  mockGet.mockResolvedValue(batch({ can_sign_off: false }));
  await mount();
  expect(host.textContent).toContain('Waiting for one sign-off from Ali or Kes');
  expect(button('Yes, sign off the batch')).toBeUndefined();
});

it('a batch with a failed read cannot be signed as matching, and a failed batch cannot be signed at all', async () => {
  mockGet.mockResolvedValue(batch({ report: report({ failed_reads: ['Alpha'] }) }));
  await mount();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('1 reads failed (Alpha)');
  expect(button('Yes, sign off the batch').disabled).toBe(true);
  act(() => root.unmount()); host.remove();
  mockGet.mockResolvedValue(batch({ status: 'failed', failure_class: 'Interrupted', report: null }));
  await mount();
  expect(host.textContent).toContain('Failed (Interrupted)');
  expect(button('No')).toBeUndefined();
});

it('says why a batch could not start', async () => {
  mockList.mockResolvedValue([]);
  mockStart.mockRejectedValue({ response: { data: { error: 'This server does not know which commit it was built from' } } });
  await mount();
  await click('Have the agent run them all');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('does not know which commit');
});
