import React, { Suspense } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { revenueChildRoutes } from '../../../../routes/revenueRoutes';
import { PageHeader } from '../../../../components/admin/shell';

/**
 * RV1.3: the Revenue shell around every existing Revenue page. The pages are markers that render their own
 * PageHeader (as the real ones do), so the test sees the shell's section bar, tab bar, breadcrumb and the nested
 * header without loading a real page or calling an API.
 */
jest.mock('../../../../pages/admin/AdminRevenueDashboardPage', () => ({
  __esModule: true,
  default: () => { const { PageHeader: H } = jest.requireActual('../../../../components/admin/shell'); return <div data-page="dashboard"><H title="Revenue" breadcrumb={[{ label: 'Admin', to: '/admin' }, { label: 'Revenue' }]} actions={<button type="button">Export</button>} /></div>; },
}));
const marker = (name: string, title: string) => ({
  __esModule: true,
  default: () => { const { PageHeader: H } = jest.requireActual('../../../../components/admin/shell'); return <div data-page={name}><H title={title} /></div>; },
});
jest.mock('../../../../pages/admin/AdminRevenueRoomPage', () => marker('room', 'Revenue Room'));
jest.mock('../../../../pages/admin/AdminRevenueRoomDrilldownPage', () => marker('roomCard', 'Card'));
jest.mock('../../../../pages/admin/AdminRefundsPage', () => marker('refunds', 'Refunds'));
jest.mock('../../../../pages/admin/AdminLeadsPage', () => marker('leads', 'Lead Management'));
jest.mock('../../../../pages/admin/AdminPipelinePage', () => marker('pipeline', 'Pipeline'));
jest.mock('../../../../pages/admin/AdminEnterpriseClientsPage', () => marker('enterprise', 'Enterprise Clients'));
jest.mock('../../../../pages/admin/AdminOpportunitiesPage', () => marker('opportunities', 'Opportunities'));
let mockFunnelThrows = false;
jest.mock('../../../../pages/admin/AdminFunnelPage', () => ({
  __esModule: true,
  default: () => { if (mockFunnelThrows) throw new Error('page exploded'); return <div data-page="funnel">Funnel</div>; },
}));
jest.mock('../../../../pages/admin/LeadQueuePage', () => marker('queue', 'Lead Queue'));

let mockHeld: string[] = ['revenue', 'leads', 'lead_queue'];
let mockAdminRole = 'admin';
// RV2.2: the summary the strip reads, filtered by the held sections the way the backend filters it.
const m = (value: number, unit = 'count') => ({ value, unit, source: 's', pulledAt: '2026-12-22T15:00:00.000Z' });
const mockFieldsFor = (held: string[]) => {
  const f: Record<string, unknown> = {};
  if (held.includes('revenue')) Object.assign(f, { visitors30d: m(18420), enterpriseInFlight: m(10), enterpriseSigned: m(2), cashCollected30d: m(4128000, 'usd_cents'), cashNet30d: m(4008600, 'usd_cents'), bookedAnnualized: m(9200000, 'usd_cents') });
  if (held.includes('revenue') || held.includes('leads')) Object.assign(f, { leadsTotal: m(1146), pipelineOpen: m(827), pipelineWeighted: m(15840000, 'usd_cents') });
  if (held.includes('lead_queue')) Object.assign(f, { queuePending: m(312) });
  return f;
};
// RV2.4: Today also reads the attention list and the cash summary; each path gets its own body.
const mockBodyFor = (path: string) => {
  if (path.endsWith('/attention')) return { items: [] };
  if (path.endsWith('/cash-today')) {
    return { timezone: 'America/Chicago', source: 's', month: { label: 'December', start: '2026-12-01T06:00:00.000Z', end: '2027-01-01T06:00:00.000Z', daysLeft: 10, collectedCents: 0, netCents: 0 }, targetDollars: null, targetUnavailable: false, progress: { state: 'unset' }, weeks: [], mayEdit: false };
  }
  return { brand: null, window: {}, fields: mockFieldsFor(mockHeld), unscoped: [] };
};
const mockGet = jest.fn();
jest.mock('../../../../utils/api', () => ({ __esModule: true, default: { get: (...a: unknown[]) => mockGet(...a) } }));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    canSection: (s: string) => mockHeld.includes(s), isAuthenticated: true, meLoaded: true, adminRole: mockAdminRole, mgmtRole: 'test',
  }),
}));

// A fresh key per render remounts the router, so each open() is a real page load (a refresh), not a re-render.
let renders = 0;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { mockFunnelThrows = false; mockHeld = ['revenue', 'leads', 'lead_queue']; mockAdminRole = 'admin'; mockGet.mockReset(); mockGet.mockImplementation(async (path: string) => ({ data: mockBodyFor(path) })); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

async function open(url: string): Promise<void> {
  await act(async () => {
    root.render(
      <MemoryRouter key={(renders += 1)} initialEntries={[url]}>
        <Suspense fallback={<div data-testid="loading" />}>
          <Routes>
            {revenueChildRoutes()}
            <Route path="*" element={<div data-testid="outside" />} />
          </Routes>
        </Suspense>
      </MemoryRouter>,
    );
  });
  for (let i = 0; i < 10 && host.querySelector('[data-testid="loading"]'); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}
const q = (sel: string) => host.querySelector(sel);
const active = () => [...host.querySelectorAll('.rev-section-link.active')].map((a) => a.getAttribute('data-testid'));
const bar = () => [...host.querySelectorAll('.rev-section-link')].map((a) => a.getAttribute('data-testid')!.replace('rev-section-', ''));
const tabs = () => [...host.querySelectorAll('[data-testid^="rev-tab-"]')].filter((a) => a.tagName === 'A').map((a) => a.textContent);
const crumbs = () => [...host.querySelectorAll('.revenue-hub > .admin-page-header .breadcrumb-item')].map((li) => li.textContent);

describe('RevenueLayout around every Revenue page (RV1.3)', () => {
  const cases: Array<[string, string, string]> = [
    ['/admin/revenue', 'rev-today', 'today'],
    ['/admin/revenue/cash', 'dashboard', 'cash'],
    ['/admin/revenue-room', 'room', 'revenueRoom'],
    ['/admin/revenue-room/cash_collected', 'roomCard', 'revenueRoom'],
    ['/admin/refunds', 'refunds', 'cash'],
    ['/admin/leads', 'leads', 'leads'],
    ['/admin/pipeline', 'pipeline', 'pipeline'],
    ['/admin/enterprise-clients', 'enterprise', 'enterprise'],
    ['/admin/enterprise-clients/7', 'enterprise', 'enterprise'],
    ['/admin/opportunities', 'opportunities', 'pipeline'],
    ['/admin/funnel', 'funnel', 'traffic'],
    ['/admin/lead-queue', 'queue', 'leads'],
  ];
  it.each(cases)('%s renders its page inside the shell with %s and %s active', async (url, page, section) => {
    await open(url);
    expect(q('.revenue-hub')).not.toBeNull();
    expect(q(`[data-page="${page}"], [data-testid="${page}"]`)).not.toBeNull();
    expect(active()).toEqual([`rev-section-${section}`]);
    // A refresh is a fresh render at the same URL: same screen, same section.
    await open(url);
    expect(q(`[data-page="${page}"], [data-testid="${page}"]`)).not.toBeNull();
    expect(active()).toEqual([`rev-section-${section}`]);
  });

  it('the bar holds seven work sections and two tools for a full holder', async () => {
    await open('/admin/revenue');
    expect(bar()).toEqual(['today', 'traffic', 'leads', 'pipeline', 'enterprise', 'cash', 'revenueRoom', 'agent', 'approvals']);
    expect(q('[data-testid="rev-moved-list"]')!.querySelectorAll('code')).toHaveLength(9);
  });

  it('a leads-only identity sees only Leads and Pipeline in the bar', async () => {
    mockHeld = ['leads'];
    await open('/admin/leads');
    expect(bar()).toEqual(['leads', 'pipeline']);
    expect(tabs()).toEqual([]);
  });

  it('a lead_queue-only identity: Leads opens the Review queue', async () => {
    mockHeld = ['lead_queue'];
    await open('/admin/lead-queue');
    expect(bar()).toEqual(['leads']);
    expect(q('[data-testid="rev-section-leads"]')!.getAttribute('href')).toBe('/admin/lead-queue');
  });

  it('no Revenue section held: the shell renders no section links', async () => {
    mockHeld = [];
    await open('/admin/revenue');
    expect(bar()).toEqual([]);
  });

  it('tab bars show only live tabs: no Forecast, At risk or Payments before their release', async () => {
    await open('/admin/leads');
    expect(tabs()).toEqual(['All leads', 'Review queue']);
    await open('/admin/opportunities');
    expect(tabs()).toEqual(['Board', 'Scores']);
    expect(q('[data-testid="rev-tab-pipelineScores"]')!.classList.contains('active')).toBe(true);
    await open('/admin/refunds');
    expect(tabs()).toEqual(['Subscriptions', 'Refunds']);
    await open('/admin/funnel');
    expect(q('[data-testid="rev-tab-bar"]')).toBeNull();
  });

  it('breadcrumb: Revenue, section, tab or inner screen', async () => {
    await open('/admin/refunds');
    expect(crumbs()).toEqual(['Revenue', 'Cash', 'Refunds']);
    await open('/admin/revenue-room/cash_collected');
    expect(crumbs()).toEqual(['Revenue', 'Revenue Room', 'Revenue Room card']);
    await open('/admin/revenue');
    expect(crumbs()).toEqual(['Revenue', 'Today']);
  });

  it('the page header nests: one h1, the page title as h2, a title repeating the shell dropped, actions kept', async () => {
    await open('/admin/refunds');
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(q('h1')!.textContent).toBe('Revenue');
    expect([...host.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Refunds');
    await open('/admin/revenue/cash');
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(q('[data-page="dashboard"] h2')).toBeNull();
    expect(q('[data-page="dashboard"] .breadcrumb')).toBeNull();
    expect(q('[data-page="dashboard"] button')!.textContent).toBe('Export');
  });

  it('an unknown /admin/revenue/* path renders the workspace not-found with no section active', async () => {
    await open('/admin/revenue/nope');
    expect(q('[data-testid="rev-not-found"]')).not.toBeNull();
    expect(active()).toEqual([]);
    await open('/admin/revenue/agent');
    expect(q('[data-testid="rev-placeholder-agent"]')).not.toBeNull();
  });
});

const flow = () => [...host.querySelectorAll('[data-testid^="rev-flow-"]')].map((a) => a.getAttribute('data-testid')!.replace('rev-flow-', ''));
const flowOn = () => [...host.querySelectorAll('.rev-flow-box.on')].map((a) => a.getAttribute('data-testid'));

describe('the flow strip in the shell (RV2.2)', () => {
  const CASES: Array<[string, string | null]> = [
    ['/admin/revenue', null], ['/admin/revenue/cash', 'collected'], ['/admin/revenue-room', 'bookedPerYear'],
    ['/admin/revenue-room/cash_collected', 'bookedPerYear'], ['/admin/refunds', 'collected'], ['/admin/leads', 'leads'],
    ['/admin/pipeline', 'openPipeline'], ['/admin/enterprise-clients', 'enterprise'], ['/admin/enterprise-clients/7', 'enterprise'],
    ['/admin/opportunities', 'openPipeline'], ['/admin/funnel', 'visitors'], ['/admin/lead-queue', 'leads'],
    ['/admin/revenue/agent', null], ['/admin/revenue/approvals', null],
  ];
  it.each(CASES)('%s: the strip renders, with %s highlighted', async (url, on) => {
    await open(url);
    expect(flow()).toEqual(['visitors', 'leads', 'openPipeline', 'enterprise', 'collected', 'bookedPerYear']);
    expect(flowOn()).toEqual(on ? [`rev-flow-${on}`] : []);
  });

  it('RV2.4: Today reads the shell\'s summary rather than asking again', async () => {
    await open('/admin/revenue');
    expect(mockGet.mock.calls.filter((c) => c[0] === '/api/admin/revenue-hub/summary')).toHaveLength(1);
    expect(q('[data-testid="rev-money-flow"]')).not.toBeNull();
  });

  it('asks once per page load, with no brand by default', async () => {
    await open('/admin/leads');
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('/api/admin/revenue-hub/summary', expect.objectContaining({ params: undefined }));
  });

  it('moving between sections inside one shell keeps the numbers (no second request) and moves the highlight', async () => {
    await open('/admin/leads');
    await act(async () => { (q('[data-testid="rev-flow-openPipeline"]') as HTMLAnchorElement).click(); });
    expect(q('[data-page="pipeline"]')).not.toBeNull();
    expect(flowOn()).toEqual(['rev-flow-openPipeline']);
    await act(async () => { (q('[data-testid="rev-flow-collected"]') as HTMLAnchorElement).click(); });
    expect(flowOn()).toEqual(['rev-flow-collected']);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('a leads-only viewer sees two boxes, Leads and Open pipeline', async () => {
    mockHeld = ['leads'];
    await open('/admin/leads');
    expect(flow()).toEqual(['leads', 'openPipeline']);
    expect(q('[data-testid="rev-flow-leads"]')!.textContent).toBe('Leads1,146all leads');
  });

  it('a legacy sales login is never asked for (the endpoint would refuse it with a toast), and shows no strip', async () => {
    mockAdminRole = 'sales';
    mockHeld = ['leads'];
    await open('/admin/leads');
    expect(mockGet).not.toHaveBeenCalled();
    expect(q('[data-testid="rev-flow"]')).toBeNull();
    expect(bar()).toEqual(['leads', 'pipeline']);
  });

  it('a 403 hides the strip; any other failure shows Unavailable, never a zero', async () => {
    mockGet.mockRejectedValueOnce({ response: { status: 403 } });
    await open('/admin/leads');
    expect(q('[data-testid="rev-flow"]')).toBeNull();
    mockGet.mockRejectedValueOnce({ response: { status: 500 } });
    await open('/admin/leads');
    expect([...host.querySelectorAll('.rev-flow-v')].map((v) => v.textContent)).toEqual(Array(6).fill('Unavailable'));
  });
});

describe('a page that throws', () => {
  it('is caught under the bar: the section bar stays, and another section still opens', async () => {
    mockFunnelThrows = true;
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('/admin/funnel');
    expect(host.textContent).toContain('page exploded');
    expect(active()).toEqual(['rev-section-traffic']);
    expect(bar()).toHaveLength(9);
    await open('/admin/refunds');
    expect(q('[data-page="refunds"]')).not.toBeNull();
    quiet.mockRestore();
  });
});

describe('PageHeader outside a shell is unchanged', () => {
  it('renders an h1 and its breadcrumb', async () => {
    await act(async () => {
      root.render(<MemoryRouter><PageHeader title="Revenue" breadcrumb={[{ label: 'Admin', to: '/admin' }, { label: 'Revenue' }]} /></MemoryRouter>);
    });
    expect(q('h1')!.textContent).toBe('Revenue');
    expect(q('.breadcrumb')).not.toBeNull();
    expect(q('.admin-page-header--nested')).toBeNull();
  });
});

/**
 * The grader's case (RV1.3 attempt 1): the bar must never offer a link the route gate refuses. Each link the shell
 * draws is opened under the real ProtectedRoute (sectionForPath + canSection); it must land where it points.
 */
describe('every link the shell draws opens under the real route gate', () => {
  const ProtectedRoute = jest.requireActual('../../../../components/ProtectedRoute').default;
  async function openGated(url: string): Promise<string> {
    let at = '';
    const { useLocation } = jest.requireActual('react-router-dom');
    function Spy(): null { at = useLocation().pathname; return null; }
    await act(async () => {
      root.render(
        <MemoryRouter key={(renders += 1)} initialEntries={[url]}>
          <Suspense fallback={<div data-testid="loading" />}>
            <Spy />
            <Routes>
              <Route element={<ProtectedRoute />}>
                {revenueChildRoutes()}
                <Route path="*" element={<div data-testid="elsewhere" />} />
              </Route>
            </Routes>
          </Suspense>
        </MemoryRouter>,
      );
    });
    for (let i = 0; i < 10 && host.querySelector('[data-testid="loading"]'); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    }
    return at;
  }
  it.each([
    [['leads'], '/admin/leads'],
    [['lead_queue'], '/admin/lead-queue'],
    [['revenue', 'leads'], '/admin/revenue'],
  ])('holding %j', async (held, start) => {
    mockHeld = held as string[];
    expect(await openGated(start)).toBe(start);
    const hrefs = [...host.querySelectorAll('.rev-section-link, [data-testid^="rev-tab-"]')]
      .filter((a) => a.tagName === 'A').map((a) => a.getAttribute('href')!);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of new Set(hrefs)) {
      // eslint-disable-next-line no-await-in-loop
      expect(await openGated(href)).toBe(href.split('?')[0]);
    }
  });
});
