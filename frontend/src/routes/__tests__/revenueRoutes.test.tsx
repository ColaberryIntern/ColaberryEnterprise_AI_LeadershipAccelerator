import React, { Suspense } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import fs from 'fs';
import path from 'path';
import { revenueChildRoutes } from '../revenueRoutes';

/**
 * RV1.1: the Revenue routes moved from adminRoutes.tsx to revenueRoutes.tsx with no behavior change. This pins the
 * route table: every path still renders the same page component, both redirects still land on the Revenue Room, and
 * /admin/leads/:id still forwards to the People 360. Each page is replaced by a marker so the test reads which
 * component a path resolves to without loading the real page.
 * RV1.3 (A2): /admin/revenue is Today now and the old dashboard is at /admin/revenue/cash; an unknown
 * /admin/revenue/* path renders the workspace's own not-found.
 */
const marker = (name: string) => ({ __esModule: true, default: () => <div data-page={name}>{name}</div> });
jest.mock('../../pages/admin/AdminRevenueDashboardPage', () => marker('AdminRevenueDashboardPage'));
jest.mock('../../pages/admin/AdminRevenueRoomPage', () => marker('AdminRevenueRoomPage'));
jest.mock('../../pages/admin/AdminRevenueRoomDrilldownPage', () => marker('AdminRevenueRoomDrilldownPage'));
jest.mock('../../pages/admin/AdminRefundsPage', () => marker('AdminRefundsPage'));
jest.mock('../../pages/admin/AdminLeadsPage', () => marker('AdminLeadsPage'));
jest.mock('../../pages/admin/AdminPipelinePage', () => marker('AdminPipelinePage'));
jest.mock('../../pages/admin/AdminEnterpriseClientsPage', () => marker('AdminEnterpriseClientsPage'));
jest.mock('../../pages/admin/AdminOpportunitiesPage', () => marker('AdminOpportunitiesPage'));
jest.mock('../../pages/admin/AdminFunnelPage', () => marker('AdminFunnelPage'));
jest.mock('../../pages/admin/LeadQueuePage', () => marker('LeadQueuePage'));
jest.mock('../../pages/admin/revenue/today/TodayPage', () => marker('TodayPage'));
// RV1.3: the real shell renders around the pages; it reads the viewer's sections from useAuth.
jest.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ canSection: () => true }) }));

function Where(): React.ReactElement {
  const { pathname } = useLocation();
  return <div data-page={`at:${pathname}`}>{pathname}</div>;
}

// A fresh key per render remounts the router, so each open() is a real page load (a refresh), not a re-render.
let renders = 0;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

async function pageAt(url: string): Promise<string | null> {
  await act(async () => {
    root.render(
      <MemoryRouter key={(renders += 1)} initialEntries={[url]}>
        <Suspense fallback={<div data-page="loading" />}>
          <Routes>
            {revenueChildRoutes()}
            <Route path="/admin/people/:ref" element={<Where />} />
            <Route path="*" element={<div data-page="not-found" />} />
          </Routes>
        </Suspense>
      </MemoryRouter>,
    );
  });
  // Lazy pages resolve on a later tick.
  for (let i = 0; i < 5 && host.querySelector('[data-page="loading"]'); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
  if (host.querySelector('[data-testid="rev-not-found"]')) return 'rev-not-found';
  if (host.querySelector('[data-testid="rev-placeholder-today"]')) return 'TodayPlaceholder';
  return host.querySelector('[data-page]')?.getAttribute('data-page') ?? null;
}

describe('revenueRoutes: the same route table adminRoutes.tsx declared before RV1.1', () => {
  const table: Array<[string, string]> = [
    ['/admin/revenue', 'TodayPage'],
    ['/admin/revenue/cash', 'AdminRevenueDashboardPage'],
    ['/admin/revenue-room', 'AdminRevenueRoomPage'],
    ['/admin/revenue-room/memberships', 'AdminRevenueRoomDrilldownPage'],
    ['/admin/refunds', 'AdminRefundsPage'],
    ['/admin/leads', 'AdminLeadsPage'],
    ['/admin/pipeline', 'AdminPipelinePage'],
    ['/admin/enterprise-clients', 'AdminEnterpriseClientsPage'],
    ['/admin/enterprise-clients/42', 'AdminEnterpriseClientsPage'],
    ['/admin/opportunities', 'AdminOpportunitiesPage'],
    ['/admin/funnel', 'AdminFunnelPage'],
    ['/admin/lead-queue', 'LeadQueuePage'],
  ];
  it.each(table)('%s renders %s', async (url, page) => {
    expect(await pageAt(url)).toBe(page);
  });

  it.each(['/admin/commercialization', '/admin/revenue-flow'])('%s redirects to the Revenue Room', async (url) => {
    expect(await pageAt(url)).toBe('AdminRevenueRoomPage');
  });

  it('/admin/leads/:id forwards to the People 360 for that lead', async () => {
    expect(await pageAt('/admin/leads/17')).toBe('at:/admin/people/lead%3A17');
  });

  it('an unknown /admin/revenue/* path is the workspace not-found; other unknown paths fall through', async () => {
    expect(await pageAt('/admin/revenue/nope')).toBe('rev-not-found');
    expect(await pageAt('/admin/revenue-roomx')).toBe('not-found');
  });

  it('adminRoutes.tsx no longer declares any Revenue route itself, and mounts revenueChildRoutes()', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'adminRoutes.tsx'), 'utf8');
    for (const [url] of table) expect(src).not.toContain(`path="${url}"`);
    expect(src).toContain('{revenueChildRoutes()}');
  });
});
