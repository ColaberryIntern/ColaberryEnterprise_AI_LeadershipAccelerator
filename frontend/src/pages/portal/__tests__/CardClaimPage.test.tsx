/**
 * SC8.4: the page the card's sign-in email lands on. Signed in: claims the visit ONCE (even under StrictMode) and
 * continues to the client site; 403/409 explain; a failure offers a retry. Signed out: sign-in with this page as next,
 * and nothing is claimed. The claim route itself is covered by backend cardSessionClaim.test.ts.
 */
const mockClaim = jest.fn();
jest.mock('../../../services/cardClaimApi', () => ({
  ...jest.requireActual('../../../services/cardClaimApi'),
  claimCardSession: (...a: unknown[]) => mockClaim(...a),
}));
let mockAuthed = true;
jest.mock('../../../contexts/ParticipantAuthContext', () => ({ useParticipantAuth: () => ({ isAuthenticated: mockAuthed }) }));

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import CardClaimPage from '../CardClaimPage';
import { claimOutcome } from '../../../services/cardClaimApi';
import { safeNextPath } from '../../../utils/safeNextPath';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = '5e550000-0000-4000-8000-000000000001';
let container: HTMLDivElement;
let root: Root | null = null;

function Where(): React.ReactElement { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p>; }

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthed = true;
  mockClaim.mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
});
afterEach(() => { act(() => root?.unmount()); root = null; container.remove(); });

async function render(path = `/portal/client/card/${SID}`, strict = false): Promise<void> {
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/portal/client/card/:sessionId" element={<CardClaimPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  await act(async () => { root = createRoot(container); root.render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree); });
}
const where = () => container.querySelector('[data-testid="where"]')?.textContent;
const reject = (status: number) => mockClaim.mockRejectedValueOnce({ response: { status } });

describe('CardClaimPage', () => {
  it('signed in: claims this visit once, then continues to the client site', async () => {
    await render();
    expect(mockClaim).toHaveBeenCalledTimes(1);
    expect(mockClaim).toHaveBeenCalledWith(SID);
    expect(where()).toBe('/ai-project');
  });

  it('StrictMode runs effects twice; the claim still goes once', async () => {
    await render(undefined, true);
    expect(mockClaim).toHaveBeenCalledTimes(1);
  });

  it('signed out: sign-in with this page as next, and nothing is claimed', async () => {
    mockAuthed = false;
    await render();
    expect(mockClaim).not.toHaveBeenCalled();
    expect(where()).toBe(`/portal/login?next=${encodeURIComponent(`/portal/client/card/${SID}`)}`);
  });

  it('403 (a different email): explains, keeps the visit separate, and offers the way on', async () => {
    reject(403);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('different email address');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/ai-project');
    expect(container.textContent).not.toContain('Try again');
  });

  it('409 (another account): explains', async () => {
    reject(409);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This card visit is already joined to another account.');
  });

  it('404 (unknown visit, or the switch off) does not hold the person here', async () => {
    reject(404);
    await render();
    expect(where()).toBe('/ai-project');
  });

  it('a server error offers Try again, which claims again and continues', async () => {
    reject(500);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('We could not link your card visit just now.');
    const retry = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Try again') as HTMLButtonElement;
    await act(async () => { retry.click(); });
    expect(mockClaim).toHaveBeenCalledTimes(2);
    expect(where()).toBe('/ai-project');
  });
});

describe('the landing path survives the sign-in page (PortalVerifyPage uses this copy of safeNextPath)', () => {
  it('accepts /portal/client/card/<visit id> and refuses the query-string form the plan first named', () => {
    expect(safeNextPath(`/portal/client/card/${SID}`)).toBe(`/portal/client/card/${SID}`);
    expect(safeNextPath(`/portal/client?cs=${SID}`)).toBeNull();
  });
});

describe('claimOutcome', () => {
  it('maps each answer', () => {
    expect([200, 404, 403, 409, 500, 429, 0].map(claimOutcome)).toEqual(['continue', 'continue', 'other_email', 'other_account', 'retry', 'retry', 'retry']);
  });
});
