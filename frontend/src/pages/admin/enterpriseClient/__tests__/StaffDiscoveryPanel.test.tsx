/**
 * EP2.1 staff Discovery panel: with no questionnaire, one button starts it with a fixed key (a double click makes
 * one); "Client sees it", close and assignee are one call each; answers open on demand; an unexpected reply is
 * this panel's error, never a crashed page.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';

jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), put: jest.fn(), post: jest.fn(), patch: jest.fn() } }));

/* eslint-disable import/first */
import api from '../../../../utils/api';
import StaffDiscoveryPanel from '../StaffDiscoveryPanel';
/* eslint-enable import/first */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const m = api as unknown as Record<'get' | 'put' | 'post' | 'patch', jest.Mock>;
const ID = '11111111-2222-4333-8444-555555555555';
const BASE = `/api/admin/enterprise-clients/${ID}/portal/questionnaires`;
const OVERVIEW = {
  people: [{ enrollmentId: 'sam', name: 'Sam Okafor' }],
  questionnaires: [{
    id: 'qn1', title: 'Discovery questions', status: 'open', clientVisible: false,
    sections: [{ id: 's1', title: 'Business process', assignee: null, questions: [{ id: 'bp1', text: 'Which process?', answer: 'Dispatch' }], answered: 1, total: 1 }],
  }],
};

let container: HTMLDivElement;
let root: Root | undefined;
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); }); }
async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(<StaffDiscoveryPanel clientId={ID} />); });
  await settle();
}
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;

beforeEach(() => { for (const f of Object.values(m)) f.mockReset().mockResolvedValue({ data: {} }); m.get.mockResolvedValue({ data: OVERVIEW }); });
afterEach(() => { act(() => root?.unmount()); container?.remove(); });

describe('EP2.1 StaffDiscoveryPanel', () => {
  it('no questionnaire: one button starts the standard one with a fixed key', async () => {
    m.get.mockResolvedValueOnce({ data: { questionnaires: [], people: [] } });
    await render();
    await act(async () => { button('Start discovery questions').click(); });
    await settle();
    expect(m.post).toHaveBeenCalledWith(BASE, { template: 'standard', clientKey: 'discovery-standard' });
  });

  it('client sees it, close, and the assignee are one call each; answers open on demand', async () => {
    await render();
    expect(q('[data-testid="staff-questionnaire"]')!.textContent).toContain('Internal');
    await act(async () => { (q('#dq-visible-qn1') as HTMLInputElement).click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/qn1`, { clientVisible: true });
    await act(async () => { button('Close it').click(); });
    await settle();
    expect(m.patch).toHaveBeenCalledWith(`${BASE}/qn1`, { status: 'closed' });
    const sel = q('[data-testid="staff-discovery-section"] select') as HTMLSelectElement;
    await act(async () => { sel.value = 'sam'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(m.put).toHaveBeenCalledWith(`${BASE}/sections/s1/assignee`, { enrollmentId: 'sam' });
    expect(q('[data-testid="staff-discovery-section"]')!.textContent).not.toContain('Dispatch');
    await act(async () => { button('Read answers').click(); });
    expect(q('[data-testid="staff-discovery-section"]')!.textContent).toContain('Dispatch');
  });

  it('an unexpected reply is this panel\'s error, not a crash', async () => {
    m.get.mockResolvedValueOnce({ data: { nope: true } });
    await render();
    expect(q('[role="alert"]')!.textContent).toContain('could not be loaded');
  });
});
