import React, { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/**
 * SC8.3a (R5_DESIGN_NOTE.md D2): every portal sign-in link works once. The page no longer signs in on load (an email
 * scanner opening the link would spend it); it shows one "Sign in" button that POSTs the token, guarded so a double
 * tap or React StrictMode cannot spend it twice.
 *
 * Kept from support ticket 20336934 (one student clicked a single superseded link 16 times): a failed link names the
 * commonest causes, now "each link works once" and "only the newest email works". These are copy tests on purpose:
 * the copy IS the fix, so an edit that drops it should fail rather than pass quietly.
 */
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: jest.fn() }));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../../services/guestCheckinApi', () => ({ rememberForCheckin: jest.fn() }));
jest.mock('../../../services/portalSettingsApi', () => ({ fetchSettings: jest.fn() }));

const mockNavigate = jest.fn();
let mockSearch = '';
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams(mockSearch)],
}));

import PortalVerifyPage, { USED_OR_ENDED, VERIFY_UNAVAILABLE } from '../PortalVerifyPage';
import { useParticipantAuth } from '../../../contexts/ParticipantAuthContext';
import portalApi from '../../../utils/portalApi';
import { fetchSettings } from '../../../services/portalSettingsApi';
import { rememberForCheckin } from '../../../services/guestCheckinApi';

const mockedAuth = useParticipantAuth as jest.Mock;
const api = portalApi as unknown as { get: jest.Mock; post: jest.Mock };
const mockedSettings = fetchSettings as jest.Mock;
const TOKEN = '356ae2f5-0000-4000-8000-000000000000';

let container: HTMLDivElement;
let root: Root;
let login: jest.Mock;

const mount = async (strict = false) => {
  await act(async () => { root.render(strict ? <StrictMode><PortalVerifyPage /></StrictMode> : <PortalVerifyPage />); });
};
const text = () => (container.textContent || '').replace(/\s+/g, ' ');
const button = () => Array.from(container.querySelectorAll('button')).find((b) => /Sign/.test(b.textContent || '')) as HTMLButtonElement | undefined;
const click = async () => { await act(async () => { button()!.click(); }); };

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mockNavigate.mockReset();
  login = jest.fn();
  mockedAuth.mockReturnValue({ login, isAuthenticated: false });
  api.get.mockReset();
  api.post.mockReset();
  mockedSettings.mockReset().mockRejectedValue(new Error('no settings'));
  (rememberForCheckin as jest.Mock).mockReset();
  mockSearch = `token=${TOKEN}`;
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

describe('the link does nothing until the person presses Sign in', () => {
  it('opening the page sends no request (a mail scanner cannot spend the link)', async () => {
    await mount(true);
    expect(api.post).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(text()).toContain('This link signs you in once.');
    expect(button()?.textContent).toBe('Sign in');
  });

  it('Sign in POSTs the token once, stores the session and goes to Today', async () => {
    api.post.mockResolvedValue({ data: { jwt: 'header.payload.sig', enrollment: { id: 'e1' } } });
    await mount();
    await click();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/api/portal/verify', { token: TOKEN });
    expect(login).toHaveBeenCalledWith('header.payload.sig');
    expect(mockNavigate).toHaveBeenCalledWith('/portal/today', { replace: true });
    expect(text()).not.toContain('Only the newest email works.');
  });

  it('a double tap under StrictMode still sends exactly one request', async () => {
    let settle: (v: unknown) => void = () => undefined;
    api.post.mockReturnValue(new Promise((r) => { settle = r; }));
    await mount(true);
    await act(async () => { button()!.click(); button()!.click(); });
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(button()!.disabled).toBe(true);
    expect(button()!.textContent).toContain('Signing you in');
    await act(async () => { settle({ data: { jwt: 'j' } }); });
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('a link carrying next= goes there after signing in', async () => {
    mockSearch = `token=${TOKEN}&next=%2Fportal%2Fcheckin%2Fabc`;
    api.post.mockResolvedValue({ data: { jwt: 'j' } });
    await mount();
    await click();
    expect(mockNavigate).toHaveBeenCalledWith('/portal/checkin/abc', { replace: true });
  });
});

describe('a used or expired link says why and offers a new one', () => {
  it('shows the server sentence and both causes', async () => {
    api.post.mockRejectedValue({ response: { status: 401, data: { error: USED_OR_ENDED } } });
    await mount();
    await click();
    expect(text()).toContain(USED_OR_ENDED);
    expect(text()).toContain('Each link works once.');
    expect(text()).toContain('Only the newest email works.');
    expect(text()).toContain('Send me a new one');
    expect(button()).toBeUndefined();
    expect(login).not.toHaveBeenCalled();
  });

  it('keeps next= on the new-link button', async () => {
    mockSearch = `token=${TOKEN}&next=%2Fportal%2Fcheckin%2Fabc`;
    api.post.mockRejectedValue({ response: { status: 401, data: {} } });
    await mount();
    await click();
    expect(text()).toContain(USED_OR_ENDED);
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/portal/login?next=%2Fportal%2Fcheckin%2Fabc');
  });

  it('a browser already signed in just continues (the second link in one email)', async () => {
    mockedAuth.mockReturnValue({ login, isAuthenticated: true });
    mockSearch = `token=${TOKEN}&next=%2Fportal%2Fcheckin%2Fabc`;
    api.post.mockRejectedValue({ response: { status: 401, data: { error: USED_OR_ENDED } } });
    await mount();
    await click();
    expect(mockNavigate).toHaveBeenCalledWith('/portal/checkin/abc', { replace: true });
    expect(text()).not.toContain('Send me a new one');
  });

  it('a missing token goes straight to the new-link page', async () => {
    mockSearch = '';
    await mount();
    expect(text()).toContain('No verification token provided.');
    expect(button()).toBeUndefined();
  });
});

describe('a server fault does not burn the button', () => {
  it.each([
    ['a 500', { response: { status: 500, data: { error: 'Internal server error' } } }],
    ['no answer', new Error('network down')],
  ])('%s re-arms Sign in, never shows the raw error, and a second press tries again', async (_label, err) => {
    api.post.mockRejectedValueOnce(err).mockResolvedValueOnce({ data: { jwt: 'j' } });
    await mount();
    await click();
    expect(text()).toContain(VERIFY_UNAVAILABLE);
    expect(text()).not.toContain('Internal server error');
    expect(button()?.disabled).toBe(false);
    await click();
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(login).toHaveBeenCalledWith('j');
  });
});
