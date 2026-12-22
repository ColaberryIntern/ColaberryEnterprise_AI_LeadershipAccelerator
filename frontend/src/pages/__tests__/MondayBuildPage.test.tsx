import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/** BE7.2: the Monday build sign-up. It must never show a guessed date, never claim the seat is saved, and never lose a sign-up. */
jest.mock('../../services/mondayBuildApi', () => ({ fetchMondaySession: jest.fn(), signUpForMonday: jest.fn() }));
jest.mock('../../utils/tracker', () => ({ identifyVisitor: jest.fn() }));
jest.mock('../../utils/startPortalSession', () => ({ startPortalSession: jest.fn(() => true) }));
jest.mock('react-router-dom', () => ({ Link: ({ children }: { children?: React.ReactNode }) => <span>{children}</span> }));

import { fetchMondaySession, signUpForMonday } from '../../services/mondayBuildApi';
import { identifyVisitor } from '../../utils/tracker';
import { startPortalSession } from '../../utils/startPortalSession';
import MondayBuildPage from '../MondayBuildPage';
import { fromBrandPage } from '../../services/brandPage';

const SESSION = { event_id: 'm1', title: 'Get Your Mondays Back', starts_at: '2026-12-22T00:30:00.000Z', date_label: 'Monday, December 21', time_label: '6:30 PM CT', registration_url: 'https://www.eventbrite.com/e/m1' };
const mockSession = fetchMondaySession as jest.Mock;
const mockSignUp = signUpForMonday as jest.Mock;
let root: Root;
let box: HTMLDivElement;
const $ = (s: string) => box.querySelector(s) as HTMLElement | null;

async function open(search = ''): Promise<void> {
  window.history.replaceState({}, '', `/monday-build${search}`);
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => { root.render(<MondayBuildPage />); });
}
function type(sel: string, value: string): void {
  const el = $(sel) as HTMLInputElement | HTMLSelectElement;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const fill = () => { type('#mb-name', 'Dana Reyes'); type('#mb-email', 'dana@example.com'); type('#mb-phone', '(512) 555-0142'); };
const send = () => act(async () => { $('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });

beforeEach(() => {
  jest.clearAllMocks();
  window.scrollTo = jest.fn() as never;
  mockSession.mockResolvedValue(SESSION);
  mockSignUp.mockResolvedValue({ ok: true, created: true, session: SESSION, access: { jwt: 'j', next: '/portal/today' } });
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

it('shows the session it was given, word for word', async () => {
  await open();
  expect($('[data-testid="monday-when"]')!.textContent).toBe('Monday, December 21 · 6:30 PM CTGet Your Mondays Back');
});

it('with no session, says the date is being confirmed and still takes the sign-up', async () => {
  mockSession.mockResolvedValue(null);
  mockSignUp.mockResolvedValue({ ok: true, created: true, session: null, access: null });
  await open();
  expect($('[data-testid="monday-when-tbd"]')).not.toBeNull();
  fill(); await send();
  expect(box.textContent).toContain('Your account is ready');
  expect($('[data-testid="monday-seat"]')).toBeNull();
});

it('asks what brought them only when they came from the Split the Work page', async () => {
  await open();
  expect($('#mb-heard')).toBeNull();
  expect(fromBrandPage('?from=split-the-work&tl=AB2C')).toBe(true);
  expect(fromBrandPage('?from=other')).toBe(false);
});

it('sends the address with its link code, the answer, and only the permissions that were ticked', async () => {
  await open('?from=split-the-work&tl=AB2C&utm_source=linkedin&utm_campaign=split-the-work-2027w03&utm_content=x');
  fill(); type('#mb-heard', 'linkedin');
  act(() => { ($('#mb-phone-consent') as HTMLInputElement).click(); });
  await send();
  const body = mockSignUp.mock.calls[0][0];
  expect(body).toMatchObject({ name: 'Dana Reyes', email: 'dana@example.com', phone: '(512) 555-0142', heard_from: 'linkedin', phone_consent: true, utm_source: 'linkedin', utm_campaign: 'split-the-work-2027w03' });
  expect(body).not.toHaveProperty('utm_content');
  expect(body.page_url).toContain('/monday-build?from=split-the-work&tl=AB2C');
  expect(body).not.toHaveProperty('marketing_opt_in');
  expect(identifyVisitor).toHaveBeenCalledWith('dana@example.com', expect.objectContaining({ metadata: { source_form: 'monday_build' } }));
});

it('the answer is optional', async () => {
  await open('?from=split-the-work');
  fill(); await send();
  expect(mockSignUp.mock.calls[0][0]).not.toHaveProperty('heard_from');
});

it('after signing up, the seat on Eventbrite is the first button, and the page does not say the seat is saved', async () => {
  await open();
  fill(); await send();
  expect(($('[data-testid="monday-seat"]') as HTMLAnchorElement).href).toBe(SESSION.registration_url);
  expect(box.textContent).not.toMatch(/seat is saved|you are in|see you/i);
  act(() => { $('[data-testid="monday-access"]')!.click(); });
  expect(startPortalSession).toHaveBeenCalledWith('j', '/portal/today');
});

it('an existing account is told to sign in, never signed in', async () => {
  mockSignUp.mockResolvedValue({ ok: true, created: false, session: SESSION, access: null });
  await open();
  fill(); await send();
  expect($('[data-testid="monday-access"]')).toBeNull();
  expect(box.textContent).toContain('already have an account');
});

it('a bad phone number is refused before anything is sent, and a server failure can be retried', async () => {
  await open();
  fill(); type('#mb-phone', '123'); await send();
  expect(mockSignUp).not.toHaveBeenCalled();
  expect($('[role="alert"]')).not.toBeNull();
  type('#mb-phone', '(512) 555-0142');
  mockSignUp.mockRejectedValueOnce({ response: { status: 429 } });
  await send();
  expect($('[role="alert"]')!.textContent).toContain('wait a few minutes');
  await send();
  expect($('[data-testid="monday-done"]')).not.toBeNull();
});

it('a tracker failure does not lose the confirmation', async () => {
  (identifyVisitor as jest.Mock).mockImplementation(() => { throw new Error('blocked'); });
  await open();
  fill(); await send();
  expect($('[data-testid="monday-done"]')).not.toBeNull();
});
