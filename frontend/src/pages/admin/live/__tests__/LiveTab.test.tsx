import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import axe from 'axe-core';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The Live tab (WL5.3): tiles, the questions with one-click answers, mark a moment, stream essentials, and
 * the 3-second poll that keeps the last numbers when an update fails.
 */
jest.mock('../../../../services/weeklyLiveLiveApi', () => ({
  ...jest.requireActual('../../../../services/weeklyLiveLiveApi'),
  getLiveStatus: jest.fn(), markMoment: jest.fn(), answerQuestion: jest.fn(), answerEscalation: jest.fn(),
}));

import * as liveApi from '../../../../services/weeklyLiveLiveApi';
import LiveTab, { POLL_MS } from '../workspace/LiveTab';

const api = liveApi as jest.Mocked<typeof liveApi>;
const SID = 's-ep3';
const status = (over: Partial<liveApi.LiveStatus> = {}): liveApi.LiveStatus => ({
  session: { id: SID, title: 'Stop Doing It Nightly', date: '2026-12-14', start: '18:30', end: '19:30', status: 'live', meetingLink: 'https://colaberry.zoom.us/j/8563379136', zoomMeetingId: '8563379136' },
  state: 'live', checkedIn: 34, waiting: 2,
  slide: { index: 6, number: 7, title: 'The 2 AM test', phase: 'prompt', follow: 'Run it once by hand', nextTitle: 'The bill', updatedAt: '2026-12-15T00:53:00.000Z' }, slides: 16,
  pulse: { here: 10, building: 9, stuck: 3, finished: 12 },
  escalations: [{ id: 'e1', question: 'Does the assistant need my email password?', options: ['No, it reads what you paste in', 'Later we connect it safely'], askedBy: 'Maria P.', askedAt: '2026-12-15T00:50:00.000Z' }],
  questions: [{ id: 'q1', content: 'Can I run this on my phone?', askedBy: 'Sam R.', askedAt: '2026-12-15T00:51:00.000Z' }],
  moments: [{ id: 'm1', kind: 'quote', at: '2026-12-15T00:52:10.000Z', slideIndex: 5, slideTitle: 'Six in the morning', note: null, by: 'presenter window' }],
  recording: { state: 'unknown', reason: 'Zoom reports a recording only after the class ends. Check the Zoom window.' },
  serverTime: '2026-12-15T00:53:00.000Z',
  ...over,
});

let container: HTMLDivElement; let root: Root;
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement;
const button = (text: string, within: HTMLElement = container) => Array.from(within.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); }); };
const open = async () => { act(() => { root.render(<LiveTab sessionId={SID} />); }); await flush(); };
const press = async (b: HTMLButtonElement) => { act(() => { b.click(); }); await flush(); };
const type = (input: HTMLInputElement, value: string) => {
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(() => {
  jest.clearAllMocks(); jest.useFakeTimers();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  api.getLiveStatus.mockResolvedValue(status());
  api.markMoment.mockResolvedValue({ moment: status().moments[0], deduped: false });
  api.answerQuestion.mockResolvedValue({ posted: true }); api.answerEscalation.mockResolvedValue({ posted: true });
});
afterEach(() => { act(() => root.unmount()); container.remove(); jest.useRealTimers(); });

it('shows the room: live pill with the slide, the four tiles, and the stream essentials', async () => {
  await open();
  expect(q('lv-pill').textContent).toBe('● LIVE · slide 7 of 16');
  expect(Array.from(container.querySelectorAll('.clw-kpi')).map((k) => k.textContent)).toEqual(['34checked in', '7 / 16The 2 AM test', '2questions for you', 'Check Zoomrecording']);
  const ess = q('lv-essentials').textContent;
  expect(ess).toContain('2 checked in before class'); expect(ess).toContain('3 stuck · 9 building · 12 finished · 10 here');
  expect(ess).toContain('The bill'); expect(ess).toContain('Run it once by hand');
  expect(q('lv-moments').textContent).toContain('Great line · slide 6, Six in the morning');
  expect(q('lv-moments').textContent).toContain('From the presenter window (M)');
});

it('polls every 3 seconds; a failed update keeps the last numbers and says so', async () => {
  await open();
  expect(api.getLiveStatus).toHaveBeenCalledTimes(1);
  api.getLiveStatus.mockRejectedValueOnce(new Error('502'));
  await act(async () => { jest.advanceTimersByTime(POLL_MS); }); await flush();
  expect(api.getLiveStatus).toHaveBeenCalledTimes(2);
  expect(q('lv-in').textContent).toBe('34checked in');
  expect(container.querySelector('[role="alert"]')!.textContent).toMatch(/last update failed/);
  api.getLiveStatus.mockResolvedValueOnce(status({ checkedIn: 35 }));
  await act(async () => { jest.advanceTimersByTime(POLL_MS); }); await flush();
  expect(q('lv-in').textContent).toBe('35checked in'); expect(container.querySelector('[role="alert"]')).toBeNull();
});

it('a first load that fails says so instead of showing empty tiles', async () => {
  api.getLiveStatus.mockRejectedValue(new Error('500'));
  await open();
  expect(container.querySelector('[role="alert"]')!.textContent).toMatch(/could not be loaded/);
  expect(container.querySelector('.clw-kpi')).toBeNull();
});

it('stops polling when the tab closes', async () => {
  await open();
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => { jest.advanceTimersByTime(POLL_MS * 3); }); await flush();
  expect(api.getLiveStatus).toHaveBeenCalledTimes(1);
});

it('marks moments: Great line, Funny, and a typed note', async () => {
  await open();
  await press(button('Great line'));
  expect(api.markMoment).toHaveBeenLastCalledWith(SID, 'quote', undefined);
  await press(button('Funny'));
  expect(api.markMoment).toHaveBeenLastCalledWith(SID, 'clip', 'Funny');
  expect(button('Save note').disabled).toBe(true);
  type(container.querySelector('input[aria-label="A note for the clips"]') as HTMLInputElement, ' Ali laughs at the bill ');
  await press(button('Save note'));
  expect(api.markMoment).toHaveBeenLastCalledWith(SID, 'note', 'Ali laughs at the bill');
});

it('answers a chat escalation with an option, Skip, or a typed answer, then refreshes', async () => {
  await open();
  const box = q('lv-esc-e1');
  expect(box.textContent).toContain('Asked in the chat by Maria P.');
  await press(button('Later we connect it safely', box));
  expect(api.answerEscalation).toHaveBeenLastCalledWith(SID, 'e1', { choice: 1 });
  await press(button('Skip', box));
  expect(api.answerEscalation).toHaveBeenLastCalledWith(SID, 'e1', { choice: 'skip' });
  type(box.querySelector('input') as HTMLInputElement, 'Never. Paste the text instead.');
  await press(button('Post', box));
  expect(api.answerEscalation).toHaveBeenLastCalledWith(SID, 'e1', { text: 'Never. Paste the text instead.' });
  expect(api.getLiveStatus.mock.calls.length).toBeGreaterThanOrEqual(4);
});

it('answers a private question by typing, or closes it as answered out loud', async () => {
  await open();
  const box = q('lv-q-q1');
  expect(box.textContent).toContain('never with who asked');
  expect(button('Post answer', box).disabled).toBe(true);
  type(box.querySelector('input') as HTMLInputElement, 'Yes, in the Claude app.');
  await press(button('Post answer', box));
  expect(api.answerQuestion).toHaveBeenLastCalledWith(SID, 'q1', { text: 'Yes, in the Claude app.' });
  api.answerQuestion.mockRejectedValueOnce(Object.assign(new Error('409'), { response: { status: 409 } }));
  await press(button('Answered out loud', box));
  expect(api.answerQuestion).toHaveBeenLastCalledWith(SID, 'q1', { outLoud: true });
});

it('before the deck runs: not-started pill, no slide, and a missing room link is called out', async () => {
  api.getLiveStatus.mockResolvedValue(status({ state: 'not_started', slide: null, escalations: [], questions: [], moments: [], session: { ...status().session, meetingLink: null } }));
  await open();
  expect(q('lv-pill').textContent).toMatch(/^Not started/);
  expect(q('lv-questions').textContent).toContain('No questions waiting');
  expect(q('lv-essentials').textContent).toContain('No Zoom link on this class');
  expect(q('lv-moments').textContent).toContain('No moments yet');
});

it('passes axe', async () => {
  jest.useRealTimers();
  await open();
  const r = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
