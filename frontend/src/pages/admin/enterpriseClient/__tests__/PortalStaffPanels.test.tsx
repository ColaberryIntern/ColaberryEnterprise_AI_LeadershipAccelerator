/**
 * EP1.3 staff side: the portal switch and stage, and the milestone editor. A milestone is internal until
 * ticked; adding sends a one-time key (the same key on a retry, a new one after success).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import PortalSwitchCard from '../PortalSwitchCard';
import MilestonesPanel from '../MilestonesPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'put' | 'post' | 'patch' | 'delete', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal`;

let container: HTMLDivElement;
let root: Root | undefined;
async function render(el: React.ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(el); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}
afterEach(() => { act(() => root?.unmount()); container?.remove(); Object.values(m).forEach((f) => f.mockReset()); });

describe('EP1.3 PortalSwitchCard', () => {
  it('shows closed by default and opens with one PUT; stage change saves the stage', async () => {
    m.get.mockResolvedValue({ data: { enabled: false, stage: 'discover' } });
    m.put.mockResolvedValue({ data: {} });
    await render(<PortalSwitchCard clientId={ID} />);
    expect(q('[data-testid="portal-switch"]')!.textContent).toContain('Closed');
    await act(async () => { (q('input[type="checkbox"]') as HTMLInputElement).click(); });
    await settle();
    expect(m.put).toHaveBeenCalledWith(BASE, { enabled: true });
    await act(async () => { setValue(q('select') as HTMLSelectElement, 'build'); });
    await settle();
    expect(m.put).toHaveBeenCalledWith(`${BASE}/stage`, { stage: 'build' });
  });

  it('no business account yet (409): a plain note, no switch', async () => {
    m.get.mockRejectedValue({ response: { status: 409, data: { error: 'no account' } } });
    await render(<PortalSwitchCard clientId={ID} />);
    expect(q('[data-testid="portal-note"]')!.textContent).toContain('business account');
    expect(q('[data-testid="portal-switch"]')).toBeNull();
  });
});

describe('EP1.3 MilestonesPanel', () => {
  const ROW = { id: 'm1', title: 'Build', dueOn: '2026-12-05', status: 'in_progress', whatYouSee: 'Assistant', position: 0, clientVisible: false };

  it('lists milestones, marking internal ones, and empty says so', async () => {
    m.get.mockResolvedValueOnce({ data: { milestones: [] } });
    await render(<MilestonesPanel clientId={ID} />);
    expect(q('[data-testid="milestones-empty"]')).not.toBeNull();
    act(() => root?.unmount()); container.remove();
    m.get.mockResolvedValue({ data: { milestones: [ROW] } });
    await render(<MilestonesPanel clientId={ID} />);
    expect(q('[data-testid="milestone-row"]')!.textContent).toContain('Internal');
  });

  it('add: internal unless ticked, carries a key, reuses the key after a failure, new key after success', async () => {
    m.get.mockResolvedValue({ data: { milestones: [] } });
    m.post.mockRejectedValueOnce({ response: { data: { error: 'Server busy' } } }).mockResolvedValue({ data: { created: true } });
    await render(<MilestonesPanel clientId={ID} />);
    await act(async () => { setValue(q('input[aria-label="Milestone"]') as HTMLInputElement, 'Build'); });
    const submit = async () => { await act(async () => { (q('[data-testid="milestone-add"] button[type="submit"]') as HTMLButtonElement).click(); }); await settle(); };
    await submit();
    expect(container.textContent).toContain('Server busy');
    await submit();
    const [first, second] = m.post.mock.calls.map((c) => c[1]);
    expect(first).toMatchObject({ title: 'Build', clientVisible: false, dueOn: null });
    expect(second.clientKey).toBe(first.clientKey);
    expect((q('input[aria-label="Milestone"]') as HTMLInputElement).value).toBe('');
    await act(async () => { setValue(q('input[aria-label="Milestone"]') as HTMLInputElement, 'Test'); });
    await submit();
    expect(m.post.mock.calls[2][1].clientKey).not.toBe(first.clientKey);
  });

  it('ticking "Client sees it" and changing status each send one PATCH for that milestone', async () => {
    m.get.mockResolvedValue({ data: { milestones: [ROW] } });
    m.patch.mockResolvedValue({ data: {} });
    await render(<MilestonesPanel clientId={ID} />);
    await act(async () => { (q('[data-testid="milestone-row"] input[type="checkbox"]') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/milestones/m1`, { clientVisible: true });
    await act(async () => { setValue(q('[data-testid="milestone-row"] select') as HTMLSelectElement, 'done'); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/milestones/m1`, { status: 'done' });
  });
});
