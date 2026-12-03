import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** WL9.4: the Studio class page says whether the video and transcript reached the team. */
jest.mock('../../../../services/weeklyLiveHandoffApi', () => ({ __esModule: true, getHandoff: jest.fn() }));

import { getHandoff } from '../../../../services/weeklyLiveHandoffApi';
import HandoffStatusCard, { handoffLine } from '../workspace/HandoffStatusCard';

const load = getHandoff as unknown as jest.Mock;
const H = (over: Record<string, unknown>) => ({ status: 'waiting', videoMode: null, attempts: 0, todoUrl: null, lastError: null, sentAt: null, updatedAt: '2026-12-01T03:00:00Z', ...over });

let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.resetAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const flush = () => act(async () => { await Promise.resolve(); });

it('sent: green, says how the video went, links the to-do, time in Central', async () => {
  load.mockResolvedValue({ enabled: true, handoff: H({ status: 'sent', videoMode: 'attached', todoUrl: 'https://3.basecamp.com/x/todos/1', sentAt: '2026-12-01T03:05:00Z' }) });
  act(() => root.render(<HandoffStatusCard sessionId="s1" />)); await flush();
  expect(load).toHaveBeenCalledWith('s1');
  expect(host.querySelector('.clw-done')?.textContent).toBe('Sent to the team');
  expect(host.textContent).toContain('Video attached, posted Nov 30, 9:05 PM CT');
  expect(host.querySelector('a')?.getAttribute('href')).toBe('https://3.basecamp.com/x/todos/1');
});

it('failed: red, with the stored reason', async () => {
  load.mockResolvedValue({ enabled: true, handoff: H({ status: 'failed', lastError: 'No Zoom recording of this class was found within 48 hours.' }) });
  act(() => root.render(<HandoffStatusCard sessionId="s1" />)); await flush();
  expect(host.querySelector('.clw-todo')?.textContent).toBe('Not sent');
  expect(host.textContent).toContain('within 48 hours');
});

it('a load error says so instead of showing nothing', async () => {
  load.mockRejectedValue(new Error('x'));
  act(() => root.render(<HandoffStatusCard sessionId="s1" />)); await flush();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load');
});

it('handoffLine covers off, waiting with a reason, and posting', () => {
  expect(handoffLine({ enabled: false, handoff: null }).state).toBe('off');
  expect(handoffLine({ enabled: true, handoff: null })).toMatchObject({ state: 'todo', label: 'Waiting' });
  expect(handoffLine({ enabled: true, handoff: H({ lastError: 'Waiting for the Zoom transcript.' }) as never }).detail).toBe('Waiting for the Zoom transcript.');
  expect(handoffLine({ enabled: false, handoff: H({ status: 'sent', videoMode: 'link', sentAt: null }) as never })).toMatchObject({ state: 'done', detail: 'Video as a Zoom link' });
  expect(handoffLine({ enabled: true, handoff: H({ status: 'posting' }) as never }).label).toBe('Posting now');
});
