import React, { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

/**
 * SC8.3a: the admin one-click sign-in lands here with a 1-hour session in the URL hash (backend
 * acceleratorService.getPortalLoginUrl). It stores it once as a full session, scrubs the hash and
 * goes on to a portal-only next, or Today.
 */
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: jest.fn() }));
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }));

import PortalSignInAsPage from '../PortalSignInAsPage';
import { useParticipantAuth } from '../../../contexts/ParticipantAuthContext';

let container: HTMLDivElement;
let root: Root;
let login: jest.Mock;

const mountAt = async (hash: string) => {
  window.history.replaceState(null, '', `/portal/sign-in-as${hash}`);
  await act(async () => { root.render(<StrictMode><PortalSignInAsPage /></StrictMode>); });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  mockNavigate.mockReset();
  login = jest.fn();
  (useParticipantAuth as jest.Mock).mockReturnValue({ login });
});

afterEach(() => {
  act(() => { root.unmount(); });
  container.remove();
});

describe('PortalSignInAsPage', () => {
  it('stores the hash token once (StrictMode), scrubs it and goes to Today', async () => {
    await mountAt('#t=header.payload.sig');
    expect(login).toHaveBeenCalledTimes(1);
    expect(login).toHaveBeenCalledWith('header.payload.sig');
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/portal/today');
    expect(mockNavigate).toHaveBeenCalledWith('/portal/today', { replace: true });
    // StrictMode's second effect run must not re-read the (now scrubbed) hash and report a broken link.
    expect(container.textContent).not.toContain('incomplete');
  });

  it('honors a portal next', async () => {
    await mountAt('#t=abc&next=%2Fportal%2Fclient');
    expect(mockNavigate).toHaveBeenCalledWith('/portal/client', { replace: true });
  });

  it('ignores an off-site next', async () => {
    await mountAt('#t=abc&next=https%3A%2F%2Fevil.example');
    expect(mockNavigate).toHaveBeenCalledWith('/portal/today', { replace: true });
  });

  it('with no token stores nothing and says the link is incomplete', async () => {
    await mountAt('');
    expect(login).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(container.textContent).toContain('This sign-in link is incomplete.');
  });
});
