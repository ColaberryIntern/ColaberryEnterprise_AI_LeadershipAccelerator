import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** WL9.3: the next event link is set at setup, refused when it is not Eventbrite, and the recap reads it. */
jest.mock('../../../../services/weeklyLiveRecapApi', () => ({
  __esModule: true,
  getRecap: jest.fn(),
  saveRecap: jest.fn(),
  recapError: (e: { response?: { data?: { error?: string } } }) => ({ message: e?.response?.data?.error || 'Something went wrong. Try again.', violations: [] }),
}));

import { getRecap, saveRecap } from '../../../../services/weeklyLiveRecapApi';
import NextEventLinkCard from '../NextEventLinkCard';

const get = getRecap as unknown as jest.Mock; const save = saveRecap as unknown as jest.Mock;
let host: HTMLDivElement; let root: Root;
beforeEach(() => { get.mockReset(); save.mockReset(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const $ = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
const flush = () => act(async () => { await Promise.resolve(); });
function type(value: string) {
  const el = $('next-event-input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
const render = async () => { act(() => root.render(<NextEventLinkCard sessionId="s1" />)); await flush(); };

it('shows the stored link, and says so plainly when there is none', async () => {
  get.mockResolvedValue({ nextEventUrl: 'https://www.eventbrite.com/e/ep3' });
  await render();
  expect($('next-event-input').value).toBe('https://www.eventbrite.com/e/ep3');
  expect($('next-event-missing')).toBeNull();
  expect($('next-event-save').disabled).toBe(true); // nothing changed yet

  act(() => root.unmount()); root = createRoot(host);
  get.mockResolvedValue({ nextEventUrl: '' });
  await render();
  expect($('next-event-missing').textContent).toMatch(/cannot be sent without one/);
});

it('saves an Eventbrite link and confirms it', async () => {
  get.mockResolvedValue({ nextEventUrl: '' });
  save.mockResolvedValue({ violations: [] });
  await render();
  type(' https://www.eventbrite.com/e/ep3 ');
  await act(async () => { $('next-event-save').click(); });
  expect(save).toHaveBeenCalledWith('s1', { nextEventUrl: 'https://www.eventbrite.com/e/ep3' });
  expect($('next-event-saved')).not.toBeNull();
  expect($('next-event-save').disabled).toBe(true);
});

it('refuses a link that is not Eventbrite before calling the server', async () => {
  get.mockResolvedValue({ nextEventUrl: '' });
  await render();
  type('https://www.meetup.com/e/ep3');
  await act(async () => { $('next-event-save').click(); });
  expect(save).not.toHaveBeenCalled();
  expect($('next-event-error').textContent).toBe('The next event link must be an https link on eventbrite.com.');
});

it('shows the server message when the save is refused', async () => {
  get.mockResolvedValue({ nextEventUrl: '' });
  save.mockRejectedValue({ response: { status: 400, data: { error: 'The next event link must be an https link on eventbrite.com.' } } });
  await render();
  type('https://www.eventbrite.com/e/ep3');
  await act(async () => { $('next-event-save').click(); });
  expect($('next-event-error').textContent).toMatch(/eventbrite\.com/);
  expect($('next-event-saved')).toBeNull();
});
