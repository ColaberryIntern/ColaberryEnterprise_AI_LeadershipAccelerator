import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HUB_GROUPS, type Viewer } from '../../../../adminOs/hubs';
import type { NeedsYouApiRow } from '../../../../adminOs/needsYou';
import { needsYouView } from '../../../../adminOs/needsYou';
import { NeedsYouContext } from '../../useNeedsYou';
import { RAIL_STORAGE_KEY } from '../../adminNavRail';
import { GROUP_COLLAPSE_KEY } from '../useSidebarPrefs';
import HubLayout from '../../../../pages/admin/hubs/HubLayout';

// AN3.2: the Needs you group, its badges and the rail button, drawn by the real AdminLayout with only the poll faked.
let mockAuth: Record<string, unknown> = {};
let mockRows: NeedsYouApiRow[] | null = null;
const pollCalls: boolean[] = [];
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../useAdminCampusPresence', () => ({ useAdminCampusPresence: () => undefined }));
jest.mock('../../useAdminGovContractsNav', () => ({ ...jest.requireActual('../../useAdminGovContractsNav'), useAdminGovContractsNav: () => [] }));
jest.mock('../../useAdminAgentsNav', () => ({ ...jest.requireActual('../../useAdminAgentsNav'), useAdminAgentsNav: () => [] }));
jest.mock('../../useNeedsYou', () => ({ ...jest.requireActual('../../useNeedsYou'), useNeedsYou: (on: boolean) => { pollCalls.push(on); return mockRows; } }));
jest.mock('../../../admin/SafeModeBanner', () => () => null);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL = ['dashboard', 'revenue', 'leads', 'lead_queue', 'inbox_content', 'gov_contracts', 'admissions_ops', 'career_review',
  'placement', 'program', 'campaigns', 'students'];
const ALL_OPEN = JSON.stringify(Object.fromEntries(HUB_GROUPS.filter((g) => g.label).map((g) => [g.key, false])));
const row = (key: string, count: number | null): NeedsYouApiRow =>
  (count === null ? { key, count: null, unavailable: true, errorClass: 'TimeoutError' } : { key, count });

describe('Needs you in the sidebar (AN3.2)', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => { localStorage.clear(); localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN); pollCalls.length = 0;
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  const render = async (rows: NeedsYouApiRow[] | null, sections = ALL, path = '/admin/dashboard') => {
    mockRows = rows;
    mockAuth = { adminRole: 'admin', mgmtRole: 'owner', meLoaded: true, meFallback: null, retryMe: jest.fn(), logout: jest.fn(),
      hasPortalAccount: true, sections, canSection: (s: string) => sections.includes(s) };
    const { default: AdminLayout } = await import('../../AdminLayout');
    await act(async () => {
      root.render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/admin/*" element={<AdminLayout />} /></Routes></MemoryRouter>);
    });
  };
  const group = () => host.querySelector('[data-testid="needs-you"]') as HTMLElement | null;
  const rowLinks = () => Array.from(group()?.querySelectorAll('a[data-needs-you]') ?? []) as HTMLAnchorElement[];
  const rowText = () => rowLinks().map((a) => (a.textContent || '').trim());
  const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); };
  const entry = (label: string) => Array.from(host.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-link'))
    .find((a) => a.textContent?.startsWith(label)) as HTMLElement;

  it('sits above Home, biggest first, each row linking to its queue, the badge read as "N need you"', async () => {
    await render([row('lead_queue', 3), row('maya_outbound', 12), row('content_queue', 0)]);
    const nav = host.querySelector('.admin-nav-section') as HTMLElement;
    expect(nav.firstElementChild).toBe(group());
    expect(rowText()).toEqual(['Outbound messages12, 12 need you', 'Lead review3, 3 need you']);
    expect(rowLinks().map((a) => a.getAttribute('href'))).toEqual(['/admin/outbound-approvals', '/admin/lead-queue']);
    expect(group()!.querySelector('h2')!.textContent).toBe('Needs you15, 15 need you');
  });

  it('shows five rows, then "Show N more" that reveals the rest', async () => {
    await render([row('maya_outbound', 7), row('admissions_approvals', 6), row('lead_queue', 5), row('portfolio_reviews', 4),
      row('content_queue', 3), row('placement_reviews', 2), row('gov_waiting', 1)]);
    expect(rowLinks()).toHaveLength(5);
    const more = group()!.querySelector('.admin-nav-needs__more') as HTMLButtonElement;
    expect(more.textContent).toBe('Show 2 more');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await click(more);
    expect(rowLinks()).toHaveLength(7);
    expect(more.textContent).toBe('Show fewer');
  });

  it('says "All clear" in words when every row is 0, with no badges anywhere', async () => {
    await render([row('lead_queue', 0), row('maya_outbound', 0)]);
    expect(host.querySelector('[data-testid="needs-you-clear"]')!.textContent).toBe('All clear. Nothing waiting on you.');
    expect(host.querySelectorAll('[data-testid="needs-you-badge"]')).toHaveLength(0);
  });

  it('an uncounted queue shows "?" with a tooltip, never a 0', async () => {
    await render([row('placement_reviews', null), row('lead_queue', 1)]);
    const unknown = rowLinks()[1].querySelector('.admin-nav-badge--unknown') as HTMLElement;
    expect(unknown.textContent).toBe('?, count unavailable');
    expect(unknown.getAttribute('title')).toMatch(/could not count/i);
  });

  it('draws nothing before the first load, or for a viewer with no queues', async () => {
    await render(null);
    expect(group()).toBeNull();
    act(() => root.unmount()); root = createRoot(host);
    await render([row('lead_queue', 4)], ['campaigns']);
    expect(group()).toBeNull();
    expect(host.querySelectorAll('[data-testid="needs-you-badge"]')).toHaveLength(0);
  });

  it('badges the hub entry, and a collapsed group header softly', async () => {
    await render([row('maya_outbound', 2), row('content_queue', 5), row('portfolio_reviews', 4)]);
    expect(entry('Communications').querySelector('[data-testid="needs-you-badge"]')!.textContent).toBe('7, 7 need you');
    const grow = host.querySelector('[data-group="grow"] > .admin-nav-group__header') as HTMLButtonElement;
    expect(grow.querySelector('.admin-nav-badge')).toBeNull();
    await click(grow);
    expect(grow.querySelector('.admin-nav-badge--soft')!.textContent).toBe('7, 7 need you');
  });

  it('railed: one hand icon carries the total and opens the sidebar', async () => {
    localStorage.setItem(RAIL_STORAGE_KEY, JSON.stringify({ normal: true }));
    await render([row('maya_outbound', 2), row('lead_queue', 1)]);
    expect(group()).toBeNull();
    const btn = host.querySelector('[data-testid="rail-needs-you"]') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toMatch(/3 need you/);
    expect(btn.querySelector('.admin-nav-badge--rail')!.textContent).toBe('3');
    await click(btn);
    expect(host.querySelector('[data-testid="rail-needs-you"]')).toBeNull();
    expect(group()).not.toBeNull();
  });

  it('polls only where the shell draws a sidebar', async () => {
    await render([row('lead_queue', 1)]);
    expect(pollCalls.every(Boolean)).toBe(true);
    act(() => root.unmount()); root = createRoot(host);
    await render([row('lead_queue', 1)], ALL, '/admin/intelligence');
    expect(pollCalls[pollCalls.length - 1]).toBe(false);
  });
});

describe('Needs you on a hub tab bar (AN3.2)', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it('the tab whose queue waits on the viewer carries the badge; the others do not', async () => {
    const who: Viewer = { canSection: () => true, isFullAdmin: true, hasPortalAccount: true };
    mockAuth = { adminRole: 'admin', mgmtRole: 'owner', meLoaded: true, hasPortalAccount: true, canSection: () => true };
    const view = needsYouView([row('maya_outbound', 4), row('content_queue', 0)], who);
    await act(async () => {
      root.render(
        <NeedsYouContext.Provider value={view}>
          <MemoryRouter initialEntries={['/admin/comms-hub']}>
            <Routes><Route path="/admin/*" element={<HubLayout hubKey="communications" />} /></Routes>
          </MemoryRouter>
        </NeedsYouContext.Provider>,
      );
    });
    expect(host.querySelector('[data-testid="hub-tab-outbound"] [data-testid="needs-you-badge"]')!.textContent).toBe('4, 4 need you');
    expect(host.querySelector('[data-testid="hub-tab-content-queue"] [data-testid="needs-you-badge"]')).toBeNull();
    expect(host.querySelector('[data-testid="hub-tab-calendar"] [data-testid="needs-you-badge"]')).toBeNull();
  });
});
