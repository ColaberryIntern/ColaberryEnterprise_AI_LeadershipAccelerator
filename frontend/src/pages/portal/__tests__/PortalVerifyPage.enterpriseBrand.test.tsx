import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/**
 * Ali, 2026-12-10: an Enterprise Client clicked the sign-in link in "Your demo is ready" and got a
 * red "Verification Failed / Request New Link" page in the training look, reading "Internal server
 * error". Client links (next=/portal/client) now wear the Colaberry Enterprise look, a server fault
 * is never shown raw, and student links keep the training look. SC8.3a: the page signs in only when
 * the "Sign in" button is pressed (a link works once).
 */
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: jest.fn() }));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../../services/guestCheckinApi', () => ({ rememberForCheckin: jest.fn() }));
jest.mock('../../../services/portalSettingsApi', () => ({ fetchSettings: jest.fn(() => Promise.reject(new Error('none'))) }));

const mockNavigate = jest.fn();
let mockSearch = '';
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams(mockSearch)],
}));

import PortalVerifyPage from '../PortalVerifyPage';
import { resolveVerifyBrand } from '../loginBrand';
import { useParticipantAuth } from '../../../contexts/ParticipantAuthContext';
import portalApi from '../../../utils/portalApi';

const mockedAuth = useParticipantAuth as jest.Mock;
const mockedPost = (portalApi as unknown as { post: jest.Mock }).post;
const TOKEN = 'token=356ae2f5-0000-4000-8000-000000000000';

let container: HTMLDivElement;
let root: Root;
const mount = async () => { await act(async () => { root.render(<PortalVerifyPage />); }); };
const signIn = async () => {
  const b = Array.from(container.querySelectorAll('button')).find((x) => x.textContent === 'Sign in')!;
  await act(async () => { b.click(); });
};
const text = () => (container.textContent || '').replace(/\s+/g, ' ');
const html = () => container.innerHTML;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mockNavigate.mockReset();
  mockedAuth.mockReturnValue({ login: jest.fn(), isAuthenticated: false });
  mockedPost.mockReset();
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

describe('resolveVerifyBrand', () => {
  it.each([
    ['/portal/client', 'enterprise'],
    ['/ai-project', 'enterprise'],
    ['/ai-project/demo', 'enterprise'],
    ['/portal/today', 'training'],
    ['/portal/cert-prep', 'training'],
    ['/portal/clientele', 'training'],
    [null, 'training'],
  ])('%s -> %s', (next, brand) => {
    expect(resolveVerifyBrand(next as string | null)).toBe(brand);
  });
});

describe('an Enterprise Client sign-in link', () => {
  beforeEach(() => { mockSearch = `${TOKEN}&next=%2Fportal%2Fclient`; });

  it('asks to open the AI project in the Enterprise look', async () => {
    await mount();
    expect(container.querySelector('[data-brand="enterprise"]')).not.toBeNull();
    expect(container.querySelector('img[src="/colaberry-enterprise-lockup.png"]')).not.toBeNull();
    expect(text()).toContain('Open your AI project');
    expect(html()).not.toMatch(/#FB2832|rgb\(251, 40, 50\)/i);
  });

  it('fails in the Enterprise look: lockup, blue button, no training red', async () => {
    mockedPost.mockRejectedValue({ response: { status: 401, data: { error: 'This link has been used or has ended. Send me a new one.' } } });
    await mount();
    await signIn();
    expect(container.querySelector('img[src="/colaberry-enterprise-lockup.png"]')).not.toBeNull();
    expect(text()).toContain('This sign-in link did not work');
    expect(text()).toContain('Email me a new link');
    expect(text()).toContain('Only the newest email works.');
    expect(html()).not.toMatch(/#FB2832|rgb\(251, 40, 50\)/i);
  });

  it('never shows "Internal server error"', async () => {
    mockedPost.mockRejectedValue({ response: { status: 500, data: { error: 'Internal server error' } } });
    await mount();
    await signIn();
    expect(text()).not.toContain('Internal server error');
    expect(text()).toContain('We could not check this link just now. Please try again.');
  });

  it('a good link still lands on the client site', async () => {
    mockedPost.mockResolvedValue({ data: { jwt: 'header.payload.sig' } });
    await mount();
    await signIn();
    expect(mockNavigate).toHaveBeenCalledWith('/portal/client', { replace: true });
  });
});

describe('a student portal link keeps the training look', () => {
  beforeEach(() => { mockSearch = TOKEN; });

  it('training brand, training red, student copy', async () => {
    mockedPost.mockRejectedValue({ response: { status: 401, data: {} } });
    await mount();
    expect(container.querySelector('[data-brand="training"]')).not.toBeNull();
    expect(text()).toContain('Sign in to Colaberry');
    await signIn();
    expect(container.querySelector('img[src="/colaberry-enterprise-lockup.png"]')).toBeNull();
    expect(text()).toContain('This link did not work');
    expect(text()).toContain('Send me a new one');
    expect(html()).toMatch(/#FB2832|rgb\(251, 40, 50\)/i);
  });
});
