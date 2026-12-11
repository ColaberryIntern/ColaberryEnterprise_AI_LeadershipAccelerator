import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/**
 * Ali, 2026-12-10: an Enterprise Client clicked the sign-in link in "Your demo is ready" and got a
 * red "Verification Failed / Request New Link" page in the training look, reading "Internal server
 * error". Client links (next=/portal/client) now wear the Colaberry Enterprise look, a server fault
 * is never shown raw, and student links keep today's page unchanged.
 */
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: jest.fn() }));
jest.mock('../../../utils/portalApi', () => ({ __esModule: true, default: { get: jest.fn() } }));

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
const mockedGet = (portalApi as unknown as { get: jest.Mock }).get;
const TOKEN = 'token=356ae2f5-0000-4000-8000-000000000000';

let container: HTMLDivElement;
let root: Root;
const mount = async () => { await act(async () => { root.render(<PortalVerifyPage />); }); };
const text = () => (container.textContent || '').replace(/\s+/g, ' ');
const html = () => container.innerHTML;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mockNavigate.mockReset();
  mockedAuth.mockReturnValue({ login: jest.fn() });
  mockedGet.mockReset();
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

  it('fails in the Enterprise look: lockup, blue button, no training red', async () => {
    mockedGet.mockRejectedValue({ response: { status: 401, data: { error: 'Invalid or expired link. Please request a new one.' } } });
    await mount();
    expect(container.querySelector('[data-brand="enterprise"]')).not.toBeNull();
    expect(container.querySelector('img[src="/colaberry-enterprise-lockup.png"]')).not.toBeNull();
    expect(text()).toContain('This sign-in link did not work');
    expect(text()).toContain('Email me a new link');
    expect(text()).toContain('Only the newest email works.');
    expect(html()).not.toMatch(/#FB2832|rgb\(251, 40, 50\)/i);
  });

  it('never shows "Internal server error": a server fault reads as a link to replace', async () => {
    mockedGet.mockRejectedValue({ response: { status: 500, data: { error: 'Internal server error' } } });
    await mount();
    expect(text()).not.toContain('Internal server error');
    expect(text()).toContain('We could not check this link just now. Please request a new one.');
  });

  it('a good link still lands on the client site', async () => {
    mockedGet.mockResolvedValue({ data: { jwt: 'header.payload.sig' } });
    await mount();
    expect(mockNavigate).toHaveBeenCalledWith('/portal/client', { replace: true });
  });
});

describe('a student portal link is unchanged', () => {
  beforeEach(() => { mockSearch = TOKEN; });

  it('keeps the training look and copy', async () => {
    mockedGet.mockRejectedValue({ response: { status: 401, data: { error: 'Invalid or expired link. Please request a new one.' } } });
    await mount();
    expect(container.querySelector('[data-brand="training"]')).not.toBeNull();
    expect(container.querySelector('img[src="/colaberry-enterprise-lockup.png"]')).toBeNull();
    expect(text()).toContain('Verification Failed');
    expect(text()).toContain('Request New Link');
  });
});
