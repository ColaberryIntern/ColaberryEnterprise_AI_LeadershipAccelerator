/**
 * EP1.7 staff team panel: the owner and managers show as fixed admins (no role picker); a colleague's role is one
 * PUT; adding our staff sends "client sees it" false unless ticked; an access request status is one PATCH.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffTeamPanel from '../StaffTeamPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'put' | 'post' | 'patch' | 'delete', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/team`;
const OVERVIEW = {
  people: [
    { enrollmentId: 'owner', name: 'Jordan Lee', email: 'j@c.test', role: 'admin', locked: true, inviteStatus: 'active' },
    { enrollmentId: 'dana', name: 'Dana Reyes', email: 'd@c.test', role: 'viewer', locked: false, inviteStatus: 'invited' },
  ],
  ours: [],
  accessRequests: [{ id: 'ar1', system: 'Procore', detail: null, status: 'open', clientVisible: true }],
  staff: [{ id: 'a1', name: 'William' }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
function choose(sel: HTMLSelectElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
beforeEach(async () => {
  m.get.mockResolvedValue({ data: OVERVIEW });
  for (const k of ['put', 'post', 'patch'] as const) m[k].mockResolvedValue({ data: {} });
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffTeamPanel clientId={ID} />); });
  await settle();
});
afterEach(() => { act(() => root?.unmount()); container?.remove(); Object.values(m).forEach((f) => f.mockReset()); });

describe('EP1.7 StaffTeamPanel', () => {
  it('owner shows as fixed admin; a colleague\'s role is one PUT', async () => {
    const rows = container.querySelectorAll('[data-testid="staff-person"]');
    expect(rows[0].querySelector('select')).toBeNull();
    expect(rows[0].textContent).toContain('Admin (owner or manager)');
    await act(async () => { choose(rows[1].querySelector('select') as HTMLSelectElement, 'contributor'); });
    await settle();
    expect(m.put).toHaveBeenCalledWith(`${BASE}/members/dana/role`, { portalRole: 'contributor' });
  });

  it('adding our staff is internal unless ticked', async () => {
    await act(async () => { choose(q('select[aria-label="Staff member"]') as HTMLSelectElement, 'a1'); });
    await act(async () => { (Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Add to the team') as HTMLButtonElement).click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(`${BASE}/ours`, { adminUserId: 'a1', role: 'account_lead', clientVisible: false });
  });

  it('an unexpected reply shows this panel\'s error instead of crashing the client page', async () => {
    act(() => root?.unmount()); container.remove();
    m.get.mockResolvedValue({ data: { client: { id: 'x' } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(<StaffTeamPanel clientId={ID} />); });
    await settle();
    expect(container.textContent).toContain('The team could not be loaded.');
  });

  it('an access request status change is one PATCH', async () => {
    await act(async () => { choose(q('[data-testid="staff-access"] select') as HTMLSelectElement, 'granted'); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/access-requests/ar1`, { status: 'granted' });
  });
});
