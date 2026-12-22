import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import LeadQueuePage from '../LeadQueuePage';
import api from '../../../utils/api';
import { PINNED_LINKS, sectionForPath } from '../../../components/Layout/adminNav';
import { resolveLink } from '../../../components/Layout/adminNavResolve';

jest.mock('../../../utils/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
const mockApi = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'delete', jest.Mock>;
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const view = {
  campaigns: [{ id: 'c1', name: 'Cold Outbound', status: 'completed', pending: 26 }],
  items: [{ id: 'r1', name: 'Pat Example', title: 'CIO', company: 'Acme', industry: null, employee_count: 900, linkedin_url: 'https://example.test/in/pat',
    target_industries: ['retail'], app_score: 70, app_reasoning: 'Senior title.', created_at: '2026-07-10T05:00:00Z' }],
  total: 26, page: 1, total_pages: 2,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); jest.resetAllMocks(); });
const render = () => act(async () => { root.render(<LeadQueuePage />); await Promise.resolve(); await Promise.resolve(); });

it('shows the prospect, the app score and the campaign, and offers no action on them', async () => {
  mockApi.get.mockResolvedValue({ data: view });
  await render();
  for (const s of ['Pat Example', '900', '70/100', 'Senior title.', 'Not recorded', 'Cold Outbound (completed): 26 pending']) expect(host.textContent).toContain(s);
  expect(Array.from(host.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Refresh', 'Previous', 'Next']);
  for (const m of ['post', 'put', 'patch', 'delete'] as const) expect(mockApi[m]).not.toHaveBeenCalled();
});

it('asks for the next page', async () => {
  mockApi.get.mockResolvedValue({ data: view });
  await render();
  const next = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Next')!;
  await act(async () => { next.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(mockApi.get).toHaveBeenLastCalledWith('/api/admin/lead-queue', { params: { page: 2 } });
});

it('says so when the queue is empty, and when it cannot load', async () => {
  mockApi.get.mockResolvedValueOnce({ data: { campaigns: [], items: [], total: 0, page: 1, total_pages: 0 } });
  await render();
  expect(host.textContent).toContain('No prospects are waiting for review.');
  mockApi.get.mockRejectedValueOnce(new Error('down'));
  await act(async () => { host.querySelector('button')!.click(); await Promise.resolve(); await Promise.resolve(); });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load');
});

// RV1.4: the queue is the Revenue workspace's Leads > Review queue tab; the sidebar's one Revenue entry opens it for a
// reviewer who holds only lead_queue, and nobody without lead_queue is sent there.
it('is reached from the sidebar by a holder only', () => {
  const entry = PINNED_LINKS.find((l) => l.label === 'Revenue')!;
  const opens = (sections: string[]) => resolveLink(entry, (s) => sections.includes(s))?.path ?? null;
  expect(sectionForPath('/admin/lead-queue')).toBe('lead_queue');
  expect(opens(['lead_queue'])).toBe('/admin/lead-queue');
  expect(opens(['revenue'])).toBe('/admin/revenue');
  expect(opens(['dashboard'])).toBeNull();
});
