import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** WL9.2: watch a checked Short until it posts; the list shows each watch's latest verdict. */
jest.mock('../../../../services/weeklyLiveBuzzWatchApi', () => ({ __esModule: true, listBuzzWatches: jest.fn(), addBuzzWatch: jest.fn(), removeBuzzWatch: jest.fn() }));

import { addBuzzWatch, listBuzzWatches, removeBuzzWatch } from '../../../../services/weeklyLiveBuzzWatchApi';
import BuzzWatchList from '../plan/BuzzWatchList';

const list = listBuzzWatches as unknown as jest.Mock; const add = addBuzzWatch as unknown as jest.Mock; const remove = removeBuzzWatch as unknown as jest.Mock;
const W = (id: string, last_pass: boolean | null) => ({ id, slot: 'B', topic: 'avengers doomsday', names: [], queries: ['q'], post_on: '2026-12-04', last_checked_on: last_pass === null ? null : '2026-12-03', last_pass, last_reason: null, alerted_on: null });
const CHECK = { topic: 'avengers doomsday', names: ['doomsday'], likeOursQueries: ['avengers doomsday parody'] };

let host: HTMLDivElement; let root: Root;
beforeEach(() => { jest.resetAllMocks(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const $ = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
const flush = () => act(async () => { await Promise.resolve(); });
function type(id: string, value: string) {
  const el = $(id);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
}

it('lists watches with their verdicts and says when the nightly run is off', async () => {
  list.mockResolvedValue({ enabled: false, watches: [W('1', true), W('2', false), W('3', null)] });
  act(() => root.render(<BuzzWatchList check={null} />)); await flush();
  expect($('watch-off')).not.toBeNull();
  expect($('watch-list').textContent).toContain('Passing as of 2026-12-03');
  expect($('watch-list').textContent).toContain('Not passing as of 2026-12-03');
  expect($('watch-list').textContent).toContain('Not checked yet');
  expect($('watch-add')).toBeNull(); // nothing to watch until a check has run
});

it('watches the checked Short with its slot and post date, then reloads', async () => {
  list.mockResolvedValue({ enabled: true, watches: [] });
  add.mockResolvedValue({ watch: W('1', null), created: true });
  act(() => root.render(<BuzzWatchList check={CHECK} />)); await flush();
  expect($('watch-off')).toBeNull();
  expect($('watch-add').disabled).toBe(true);
  type('watch-slot', 'C'); type('watch-post-on', '2026-12-05');
  await act(async () => { $('watch-add').click(); });
  expect(add).toHaveBeenCalledWith({ slot: 'C', postOn: '2026-12-05', ...CHECK });
  expect(list).toHaveBeenCalledTimes(2);
});

it('shows the server message for the 11th watch, and stop removes a watch', async () => {
  list.mockResolvedValue({ enabled: true, watches: [W('1', true)] });
  add.mockRejectedValue({ response: { status: 409, data: { error: 'At most 10 watches can be active at once.' } } });
  remove.mockResolvedValue(undefined);
  act(() => root.render(<BuzzWatchList check={CHECK} />)); await flush();
  type('watch-post-on', '2026-12-05');
  await act(async () => { $('watch-add').click(); });
  expect($('watch-error').textContent).toMatch(/At most 10/);
  await act(async () => { (host.querySelector('[aria-label^="Stop watching Short B"]') as HTMLButtonElement).click(); });
  expect(remove).toHaveBeenCalledWith('1');
});
