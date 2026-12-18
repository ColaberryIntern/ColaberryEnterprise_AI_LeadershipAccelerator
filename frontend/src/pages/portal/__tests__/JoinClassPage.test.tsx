import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The short class link, and the hand-over from the emailed link to the check-in page. */
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ __esModule: true, useParams: () => ({ code: 'acme' }), useNavigate: () => mockNavigate }));
const mockGet = jest.fn();
jest.mock('axios', () => ({ __esModule: true, default: { create: () => ({ get: (...a: unknown[]) => mockGet(...a), post: jest.fn() }) } }));

import JoinClassPage from '../JoinClassPage';
import { loadSavedGuest, rememberForCheckin, saveGuest } from '../../../services/guestCheckinApi';

const SID = '11111111-1111-4111-8111-111111111111';
const NEXT = `/portal/class-checkin/${SID}`;
let container: HTMLDivElement;
let root: Root;
const render = async () => {
  container = document.createElement('div');
  await act(async () => { root = createRoot(container); root.render(<JoinClassPage />); });
  await act(async () => undefined);
};
beforeEach(() => { localStorage.clear(); mockNavigate.mockReset(); mockGet.mockReset(); });

describe('JoinClassPage', () => {
  afterEach(async () => { await act(async () => { root.unmount(); }); });
  it('opens the class the code points at', async () => {
    mockGet.mockResolvedValue({ data: { session_id: SID } });
    await render();
    expect(mockGet).toHaveBeenCalledWith('/api/portal/join/acme');
    expect(mockNavigate).toHaveBeenCalledWith(NEXT, { replace: true });
  });
  it('tells an unknown link apart from a dropped connection', async () => {
    mockGet.mockRejectedValue({ response: { status: 404 } });
    await render();
    expect(container.textContent).toContain('could not find that class');
    expect(container.querySelector('button')).toBeNull();
    await act(async () => { root.unmount(); });
    mockGet.mockRejectedValue(new Error('offline'));
    await render();
    expect(container.querySelector('button')!.textContent).toBe('Try again');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('rememberForCheckin', () => {
  const who = { full_name: 'Ana Ruiz', email: 'ana@x.com' };
  it('lets the check-in page resume without asking for the name again', () => {
    rememberForCheckin(NEXT, who);
    expect(loadSavedGuest(SID)).toEqual({ pass: '', name: 'Ana Ruiz', email: 'ana@x.com' });
  });
  it('ignores any other destination, missing details, and an existing check-in', () => {
    rememberForCheckin('/portal/today', who);
    rememberForCheckin(null, who);
    rememberForCheckin(NEXT, null);
    expect(localStorage.length).toBe(0);
    saveGuest(SID, { pass: 'p', name: 'Bo', email: 'bo@x.com' });
    rememberForCheckin(NEXT, who);
    expect(loadSavedGuest(SID)!.name).toBe('Bo');
  });
});
