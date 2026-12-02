import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The buzz check panel (Ali's Dec 2 rules): both parts shown with their proof links, and a failure said plainly. */
jest.mock('../../../../services/weeklyLiveBuzzApi', () => ({ __esModule: true, runBuzzCheck: jest.fn() }));
jest.mock('../../../../services/weeklyLiveBuzzWatchApi', () => ({ __esModule: true, listBuzzWatches: jest.fn().mockResolvedValue({ enabled: true, watches: [] }), addBuzzWatch: jest.fn(), removeBuzzWatch: jest.fn() }));

import { runBuzzCheck } from '../../../../services/weeklyLiveBuzzApi';
import BuzzCheckPanel from '../plan/BuzzCheckPanel';

const mockRun = runBuzzCheck as unknown as jest.Mock;
const video = (id: string, views: number) => ({ id, url: `https://www.youtube.com/watch?v=${id}`, title: `Doomsday ${id}`, channel: 'c', description: '', views, publishedAt: '2026-11-24T00:00:00Z', ageDays: 8 });
const RESULT = {
  pass: false, reason: 'People are talking about it, but 1 of the 3 videos like ours needed.', humanCheck: 'Picked by title and description, not watched.', topicName: 'avengers doomsday',
  checkedAt: '2026-12-02T16:00:00Z', searches: 2,
  topic: { pass: true, days: 3, checked: 50, meeting: 50, proof: [video('t1', 2_000_000)] },
  likeOurs: { pass: false, days: 14, checked: 4, meeting: 1, proof: [video('j1', 1_761_596)] },
};

let host: HTMLDivElement; let root: Root;
beforeEach(() => { mockRun.mockReset(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const $ = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
function type(id: string, value: string) {
  const el = $(id);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}

it('stays disabled until there is a topic and at least one joke search', () => {
  act(() => root.render(<BuzzCheckPanel />));
  expect($('buzz-run').disabled).toBe(true);
  type('buzz-topic', 'avengers doomsday');
  expect($('buzz-run').disabled).toBe(true);
  type('buzz-queries', 'avengers doomsday parody');
  expect($('buzz-run').disabled).toBe(false);
});

it('sends at most three searches and the names, then shows both parts with links', async () => {
  mockRun.mockResolvedValue(RESULT);
  act(() => root.render(<BuzzCheckPanel />));
  type('buzz-topic', ' avengers doomsday ');
  type('buzz-names', 'doomsday, , avengers 5');
  type('buzz-queries', 'a parody\nb skit\n\nc meme\nd funny');
  await act(async () => { $('buzz-run').click(); });
  expect(mockRun).toHaveBeenCalledWith({ topic: 'avengers doomsday', names: ['doomsday', 'avengers 5'], likeOursQueries: ['a parody', 'b skit', 'c meme'] });
  expect($('buzz-verdict').textContent).toContain('Did not pass');
  expect($('buzz-topic-part').textContent).toContain('Passed');
  expect($('buzz-like-part').textContent).toContain('Not yet');
  expect(($('buzz-like-part').querySelector('a') as HTMLAnchorElement).href).toBe('https://www.youtube.com/watch?v=j1');
  expect($('buzz-like-part').textContent).toContain('1,761,596 views');
  expect($('buzz-human').textContent).toMatch(/not watched/);
});

it('shows the server message when YouTube cannot be reached', async () => {
  mockRun.mockRejectedValue({ response: { status: 502, data: { error: 'YouTube could not be reached or is over its daily limit. Try again later.' } } });
  act(() => root.render(<BuzzCheckPanel />));
  type('buzz-topic', 'gta 6'); type('buzz-queries', 'gta 6 skit');
  await act(async () => { $('buzz-run').click(); });
  expect($('buzz-error').textContent).toMatch(/YouTube could not be reached/);
  expect($('buzz-result')).toBeNull();
});
