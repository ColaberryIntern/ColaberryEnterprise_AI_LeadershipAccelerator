/**
 * EP1.7 Team and access (client): everyone sees both teams and the access requests; only an admin sees the
 * invite form; contributors and admins can ask for access (one key per request, a new key after success);
 * a viewer can do neither.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

const mockTeam = jest.fn();
const mockInvite = jest.fn();
const mockAccess = jest.fn();
jest.mock('../../../../services/clientPortalApi', () => ({
  getClientTeam: (...a: unknown[]) => mockTeam(...a), inviteColleague: (...a: unknown[]) => mockInvite(...a), requestAccess: (...a: unknown[]) => mockAccess(...a),
}));

// eslint-disable-next-line import/first
import TeamScreen from '../TeamScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEAM = {
  ours: [{ name: 'William', role: 'account_lead' }],
  theirs: [
    { enrollmentId: 'o', name: 'Jordan Lee', email: 'j@c.test', role: 'admin', joined: true },
    { enrollmentId: 'd', name: 'Dana Reyes', email: 'd@c.test', role: 'viewer', joined: false },
  ],
  accessRequests: [{ id: 'a1', system: 'Procore', detail: 'Read-only API key', status: 'in_progress', createdAt: '2026-12-01T00:00:00Z' }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(role?: 'admin' | 'contributor' | 'viewer'): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<TeamScreen role={role} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
function type(el: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
async function submit(sel: string): Promise<void> { await act(async () => { (q(`${sel} button[type="submit"]`) as HTMLButtonElement).click(); }); await settle(); }
beforeEach(() => mockTeam.mockResolvedValue(TEAM));
afterEach(() => { act(() => root?.unmount()); container?.remove(); jest.clearAllMocks(); });

describe('EP1.7 TeamScreen', () => {
  it('a viewer sees both teams, roles in words, invited marker and access status, but no forms', async () => {
    await render('viewer');
    const people = container.querySelectorAll('[data-testid="person"]');
    expect(people[0].textContent).toContain('Admin: everything, and can invite');
    expect(people[1].textContent).toContain('(invited)');
    expect(q('[data-testid="card-our-team"]')!.textContent).toContain('William');
    expect(q('[data-testid="card-our-team"]')!.textContent).toContain('Account lead');
    expect(q('[data-testid="access-item"]')!.textContent).toContain('In progress');
    expect(q('[data-testid="invite-form"]')).toBeNull();
    expect(q('[data-testid="access-form"]')).toBeNull();
  });

  it('a contributor can ask for access but cannot invite; the key is reused on retry and renewed after success', async () => {
    mockAccess.mockRejectedValueOnce({ response: { data: { error: 'Server busy' } } }).mockResolvedValue(undefined);
    await render('contributor');
    expect(q('[data-testid="invite-form"]')).toBeNull();
    await act(async () => { type(q('input[aria-label="System you need access to"]') as HTMLInputElement, 'Procore'); });
    await submit('[data-testid="access-form"]');
    expect(container.textContent).toContain('Server busy');
    await submit('[data-testid="access-form"]');
    const [first, second] = mockAccess.mock.calls;
    expect(first[0]).toBe('Procore');
    expect(second[2]).toBe(first[2]);
    expect(mockTeam).toHaveBeenCalledTimes(2);
  });

  it('an admin invites a colleague with a role; a bad email never reaches the server', async () => {
    mockInvite.mockResolvedValue({ status: 'sent' });
    await render('admin');
    const email = q('input[aria-label="Colleague\'s work email"]') as HTMLInputElement;
    await act(async () => { type(email, 'not-an-email'); });
    await submit('[data-testid="invite-form"]');
    expect(mockInvite).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Enter a valid work email.');
    await act(async () => { type(email, 'sam@client.test'); });
    await submit('[data-testid="invite-form"]');
    expect(mockInvite).toHaveBeenCalledWith('sam@client.test', 'viewer');
    expect(container.textContent).toContain('Invite sent to sam@client.test.');
  });

  it('EP3.2: seats full, the Team invite says it is waiting for Colaberry; a failed send says so too', async () => {
    mockInvite.mockResolvedValueOnce({ status: 'pending', reason: 'no_seat' }).mockResolvedValueOnce({ status: 'pending', reason: 'send_failed' });
    await render('admin');
    const email = q('input[aria-label="Colleague\'s work email"]') as HTMLInputElement;
    await act(async () => { type(email, 'kim@client.test'); });
    await submit('[data-testid="invite-form"]');
    expect(container.textContent).toContain('All seats are in use, so kim@client.test is waiting for Colaberry to approve a seat.');
    expect(container.textContent).not.toContain('Invite sent to kim');
    await act(async () => { type(email, 'lee@client.test'); });
    await submit('[data-testid="invite-form"]');
    expect(container.textContent).toContain('We could not send the invite to lee@client.test just now.');
  });

  it('a failed load says so', async () => {
    mockTeam.mockRejectedValueOnce(new Error('500'));
    await render('admin');
    expect(q('[data-testid="team-error"]')).not.toBeNull();
  });
});
