import React, { Suspense } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import HubLayout from '../HubLayout';
import { hubRoute } from '../../../../routes/hubRoute';
import { PageHeader } from '../../../../components/admin/shell';
import type { Hub, HubTab } from '../../../../adminOs/hubs';

/**
 * AN2.1: the hub page frame around old pages. The pages are markers that render their own PageHeader (as the real
 * ones do), so the test sees the frame's title, breadcrumb, tab bar and the nested header without a real page.
 */

let mockHeld: string[] = ['sec_a', 'sec_b'];
let mockAdminRole = 'admin';
let mockMgmtRole: string | null = null;
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    canSection: (s: string) => mockHeld.includes(s), hasPortalAccount: true, meLoaded: true,
    adminRole: mockAdminRole, mgmtRole: mockMgmtRole, isAuthenticated: true,
  }),
}));

const tab = (key: string, label: string, path: string, section: string | undefined, extra: Partial<HubTab> = {}): HubTab =>
  ({ key, label, path, ...(section ? { section } : {}), old: { label, from: path }, ...extra });
const FIX: Hub = { key: 'test', label: 'Test Hub', icon: 'apps-line', group: 'grow', tabs: [
  tab('a', 'Alpha', '/admin/t-alpha', 'sec_a'),
  tab('b', 'Beta', '/admin/t-beta', 'sec_b'),
  tab('n', 'Docs', '/admin/t-docs', 'sec_a', { newTab: true }),
  tab('f', 'Full', '/admin/t-full', undefined, { fullAdmin: true }),
] };

const Page = ({ name, title }: { name: string; title: string }) => (
  <div data-page={name}><PageHeader title={title} breadcrumb={[{ label: 'Admin', to: '/admin' }, { label: title }]} /></div>
);
const Search = () => <div data-testid="search">{useLocation().search}</div>;
let mockThrow = false;
const Thrower = () => { if (mockThrow) throw new Error('page exploded'); return <div data-page="boom" />; };

let renders = 0;
let host: HTMLDivElement;
let root: Root;
let errSpy: jest.SpyInstance;
beforeEach(() => {
  mockHeld = ['sec_a', 'sec_b']; mockAdminRole = 'admin'; mockMgmtRole = null; mockThrow = false;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); errSpy.mockRestore(); });

async function render(url: string, tree: React.ReactNode): Promise<void> {
  await act(async () => {
    root.render(
      <MemoryRouter key={(renders += 1)} initialEntries={[url]}>
        <Suspense fallback={<div data-testid="loading" />}>
          <Routes>
            {tree}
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
// A fresh router key per call: each open() is a real page load (a refresh), not a re-render.
const open = (url: string, hubKey = 'test') => render(url, (
  <Route element={<HubLayout hubKey={hubKey} hubs={[FIX]} />}>
    <Route path="/admin/t-alpha" element={<Page name="alpha" title="Alpha page" />} />
    <Route path="/admin/t-beta" element={<Page name="beta" title="Beta page" />} />
    <Route path="/admin/t-beta/:id" element={<Page name="beta-detail" title="One beta" />} />
    <Route path="/admin/t-same" element={<Page name="same" title="Test Hub" />} />
    <Route path="/admin/t-other" element={<Page name="other" title="Other page" />} />
    <Route path="/admin/t-boom" element={<Thrower />} />
  </Route>
));
const q = (sel: string) => host.querySelector(sel);
const tabKeys = () => Array.from(host.querySelectorAll('[data-testid^="hub-tab-"]'))
  .map((e) => e.getAttribute('data-testid')).filter((k) => k !== 'hub-tab-bar');
const lit = () => Array.from(host.querySelectorAll('[data-testid="hub-tab-bar"] [aria-current="page"]'))
  .map((e) => e.getAttribute('data-testid'));

it('renders the old page inside the frame with its tab lit, the hub as h1 and the page header nested', async () => {
  await open('/admin/t-alpha');
  expect(q('[data-testid="hub-test"] [data-page="alpha"]')).not.toBeNull();
  expect(lit()).toEqual(['hub-tab-a']);
  expect(host.querySelector('h1')?.textContent).toContain('Test Hub');
  expect(host.querySelectorAll('h1')).toHaveLength(1);
  expect(q('[data-page="alpha"] h2')?.textContent).toContain('Alpha page');
  // The frame owns the trail: one breadcrumb, the hub's.
  expect(host.querySelectorAll('nav[aria-label="breadcrumb"]')).toHaveLength(1);
  expect(q('nav[aria-label="breadcrumb"]')?.textContent).toMatch(/Admin.*Test Hub.*Alpha/);
});

it('filters the tabs by the viewer\'s sections and hides full-admin tabs from a scoped login', async () => {
  mockHeld = ['sec_a']; mockMgmtRole = 'marketing';
  await open('/admin/t-alpha');
  expect(tabKeys()).toEqual(['hub-tab-a', 'hub-tab-n']);
  mockHeld = ['sec_a', 'sec_b']; mockMgmtRole = null;
  await open('/admin/t-alpha');
  expect(tabKeys()).toEqual(['hub-tab-a', 'hub-tab-b', 'hub-tab-n', 'hub-tab-f']);
});

it('a refresh on a deep page keeps its tab lit', async () => {
  await open('/admin/t-beta/42');
  expect(q('[data-page="beta-detail"]')).not.toBeNull();
  expect(lit()).toEqual(['hub-tab-b']);
  await open('/admin/t-beta/42');
  expect(lit()).toEqual(['hub-tab-b']);
});

it('opens a new-tab tab in a new browser tab, said in words', async () => {
  await open('/admin/t-alpha');
  const a = q('[data-testid="hub-tab-n"]') as HTMLAnchorElement;
  expect(a.tagName).toBe('A');
  expect(a.getAttribute('target')).toBe('_blank');
  expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  expect(a.textContent).toContain('(opens in a new tab)');
  expect(a.getAttribute('aria-current')).toBeNull();
});

it('an unknown child path still renders its page in the frame, with no tab lit', async () => {
  await open('/admin/t-other');
  expect(q('[data-testid="hub-test"] [data-page="other"]')).not.toBeNull();
  expect(lit()).toEqual([]);
});

it('hides an old page title that only repeats the hub name', async () => {
  await open('/admin/t-same');
  expect(q('[data-page="same"] h2')).toBeNull();
  expect(host.querySelector('h1')?.textContent).toContain('Test Hub');
});

it('catches a page that throws under the bar, so the viewer can still pick a tab', async () => {
  mockThrow = true;
  await open('/admin/t-boom');
  expect(host.textContent).toContain('Something went wrong');
  expect(q('[data-testid="hub-tab-bar"]')).not.toBeNull();
});

it('a single-tab viewer gets no bar, and a viewer with none still gets the page', async () => {
  mockHeld = ['sec_b']; mockMgmtRole = 'marketing';
  await open('/admin/t-beta');
  expect(q('[data-testid="hub-tab-bar"]')).toBeNull();
  expect(q('[data-page="beta"]')).not.toBeNull();
  mockHeld = [];
  await open('/admin/t-beta');
  expect(q('[data-page="beta"]')).not.toBeNull();
});

it('keeps the page\'s own query string (the Interns page\'s ?view= tabs) and still lights the tab', async () => {
  await render('/admin/t-alpha?view=projects', (
    <Route element={<HubLayout hubKey="test" hubs={[FIX]} />}>
      <Route path="/admin/t-alpha" element={<Search />} />
    </Route>
  ));
  expect(q('[data-testid="search"]')?.textContent).toBe('?view=projects');
  expect(lit()).toEqual(['hub-tab-a']);
});

it('a live-list detail page shows its tab as the current item, in place and not as a link', async () => {
  const LIVE: Hub = { ...FIX, tabs: [FIX.tabs[0],
    { key: 'c', label: 'Contracts', section: 'sec_a', live: 'gov', livePaths: [/^\/admin\/t-alpha\/c\/[a-z0-9]+$/], old: { label: 'Contracts', from: 'live:gov' } },
    FIX.tabs[1]] };
  await render('/admin/t-alpha/c/7', (
    <Route element={<HubLayout hubKey="test" hubs={[LIVE]} />}>
      <Route path="/admin/t-alpha/c/:id" element={<Page name="contract" title="One contract" />} />
    </Route>
  ));
  expect(tabKeys()).toEqual(['hub-tab-a', 'hub-tab-c', 'hub-tab-b']);
  expect(lit()).toEqual(['hub-tab-c']);
  expect((q('[data-testid="hub-tab-c"]') as HTMLElement).tagName).toBe('SPAN');
  expect(q('nav[aria-label="breadcrumb"]')?.textContent).toMatch(/Test Hub.*Contracts/);
});

it('an unknown hub key shows the page with no frame instead of breaking it', async () => {
  await open('/admin/t-alpha', 'nope');
  expect(q('[data-page="alpha"]')).not.toBeNull();
  expect(q('[data-testid^="hub-"]')).toBeNull();
});

it('hubRoute wraps real routes in the real hub\'s frame and leaves other paths alone', async () => {
  const tree = hubRoute('marketing', [
    <Route key="c" path="/admin/campaigns" element={<Page name="campaigns" title="Campaigns" />} />,
  ]);
  mockHeld = ['campaigns'];
  await render('/admin/campaigns', tree);
  expect(q('[data-testid="hub-marketing"] [data-page="campaigns"]')).not.toBeNull();
  expect(lit()).toEqual(['hub-tab-campaigns']);
  await render('/admin/somewhere', tree);
  expect(q('[data-testid="outside"]')).not.toBeNull();
});
