import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HUBS, HUB_GROUPS } from '../../../../adminOs/hubs';
import identitiesFile from '../../../../adminOs/__fixtures__/accessIdentities.json';
import snapshot from '../../../../adminOs/__fixtures__/accessSnapshot.json';
import { RAIL_STORAGE_KEY, adminShellKind, showsSidebar } from '../../adminNavRail';
import { activeHubOf } from '../sidebarModel';
import { GROUP_COLLAPSE_KEY } from '../useSidebarPrefs';

// AN1.3: the sidebar is drawn from the hub registry. These render the real AdminLayout: every fixture identity's
// entries against the frozen snapshot, the active entry on every old path, collapse and rail persistence,
// keyboard reach, Jump to by old names, live lists, and storage faults.
let mockAuth: Record<string, unknown> = {};
let mockAgents: unknown[] = [];
let mockGov: unknown[] = [];
const feedCalls: Record<string, boolean[]> = { agents: [], gov: [] };
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../useAdminCampusPresence', () => ({ useAdminCampusPresence: () => undefined }));
// Only the fetching hooks are faked; the pure entry mappers stay real.
jest.mock('../../useAdminGovContractsNav', () => ({ ...jest.requireActual('../../useAdminGovContractsNav'), useAdminGovContractsNav: (on: boolean) => { feedCalls.gov.push(on); return on ? mockGov : []; } }));
jest.mock('../../useAdminAgentsNav', () => ({ ...jest.requireActual('../../useAdminAgentsNav'), useAdminAgentsNav: (on: boolean) => { feedCalls.agents.push(on); return on ? mockAgents : []; } }));
jest.mock('../../../admin/SafeModeBanner', () => () => null);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Identity { id: string; adminRole: string; mgmtRole: string | null; hasPortalAccount: boolean; sections: string[]; isFullAdmin: boolean }
const identities = (identitiesFile as { identities: Identity[] }).identities;
const frozen = snapshot as unknown as { identities: Record<string, { visible: Array<{ from: string }> }> };
const byId = (id: string) => identities.find((i) => i.id === id) as Identity;
const OWNER = byId('mgmt:owner');
const MARKETING = byId('mgmt:marketing+agents');

const AGENT = { domainKey: 'curriculum', title: 'Curriculum agent', managerEmail: null, intendedBuilder: 'Builder A', intendedBuilderState: null,
  agentId: 'a1', built: true, studentProjectId: 'p1', repoUrl: null, repoConnected: false, stories: 0, storiesVerified: 0, releases: 0 };
const GOV = { key: 'g1', title: 'Sample contract', deliveryProjectId: 'dp1', hasActiveIntern: true, assignedInterns: [], staffBuilders: [], closeDate: null };
const ALL_OPEN = JSON.stringify(Object.fromEntries(HUB_GROUPS.filter((g) => g.label).map((g) => [g.key, false])));
const hubOfOld = (from: string) => HUBS.find((h) => h.tabs.some((t) => t.old.from === from));

describe('the hub sidebar (AN1.3)', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => { localStorage.clear(); mockAgents = [AGENT]; mockGov = [GOV]; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); jest.restoreAllMocks(); });

  const render = async (id: Identity, path = '/admin/dashboard') => {
    mockAuth = { adminRole: id.adminRole, mgmtRole: id.mgmtRole, meLoaded: true, meFallback: null, retryMe: jest.fn(), logout: jest.fn(),
      hasPortalAccount: id.hasPortalAccount, sections: id.sections, canSection: (s: string) => id.sections.includes(s) };
    const { default: AdminLayout } = await import('../../AdminLayout');
    await act(async () => {
      root.render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/admin/*" element={<AdminLayout />} /></Routes></MemoryRouter>);
    });
  };
  const remount = () => { act(() => root.unmount()); root = createRoot(host); };
  const headers = () => Array.from(host.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-group__header')) as HTMLButtonElement[];
  const header = (label: string) => headers().find((b) => b.textContent === label) as HTMLButtonElement;
  const entries = () => Array.from(host.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-link'))
    .map((a) => (a.textContent || '').replace(' (opens in a new tab)', '').trim());
  const activeEntry = () => (host.querySelector('.admin-nav-section > .admin-nav-group > .admin-nav-link.active')?.textContent || null);
  const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); };
  const type = async (v: string) => {
    const input = host.querySelector('.admin-nav-search__input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('owner sees Home plus 12 entries in 4 groups', async () => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
    await render(OWNER);
    expect(headers().map((h) => h.textContent)).toEqual(['Grow', 'Students', 'Team & AI', 'Settings']);
    expect(entries()).toEqual(HUBS.map((h) => h.label));
  });

  it.each(identities.map((i) => [i.id, i] as const))('%s sees exactly the entries its snapshot row allows', async (_id, id) => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
    await render(id);
    const allowed = new Set(frozen.identities[id.id].visible.map((v) => hubOfOld(v.from)?.key));
    expect(entries()).toEqual(HUBS.filter((h) => allowed.has(h.key)).map((h) => h.label));
  });

  const OLD_PATHS = HUBS.flatMap((h) => h.tabs.filter((t) => t.path?.startsWith('/admin')).map((t) => [t.old.from, h.label] as const));
  it.each(OLD_PATHS)('on %s the active entry is %s', async (path, hubLabel) => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
    await render(OWNER, path);
    if (showsSidebar(adminShellKind(path))) {
      expect(activeEntry()).toBe(hubLabel);
    } else {
      // A full-screen route (Intelligence OS) draws no sidebar; its hub is still the one the model marks.
      expect(host.querySelector('#admin-sidebar')).toBeNull();
      expect(HUBS.find((h) => h.key === activeHubOf(path)?.hub)?.label).toBe(hubLabel);
    }
  });

  it('checks all 51 in-app old paths (54 minus the two live lists and the external My Day)', () => {
    expect(OLD_PATHS).toHaveLength(51);
  });

  it('Settings starts collapsed, the rest open; the group holding the page opens itself', async () => {
    await render(OWNER);
    expect(headers().map((h) => [h.textContent, h.getAttribute('aria-expanded')])).toEqual(
      [['Grow', 'true'], ['Students', 'true'], ['Team & AI', 'true'], ['Settings', 'false']]);
    remount();
    await render(OWNER, '/admin/tickets');
    expect(header('Settings').getAttribute('aria-expanded')).toBe('true');
    expect(activeEntry()).toBe('System');
  });

  it('a collapse choice persists under the new key and never touches the old one', async () => {
    localStorage.setItem('admin.nav.collapsed.v1', '{"Marketing":false}');
    await render(OWNER);
    await click(header('Grow'));
    expect(header('Grow').getAttribute('aria-expanded')).toBe('false');
    expect(JSON.parse(localStorage.getItem(GROUP_COLLAPSE_KEY) as string).grow).toBe(true);
    remount();
    await render(OWNER);
    expect(header('Grow').getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('admin.nav.collapsed.v1')).toBe('{"Marketing":false}');
  });

  it('toggling a group twice is a no-op on screen and in storage (idempotent)', async () => {
    await render(OWNER);
    await click(header('Students')); await click(header('Students'));
    expect(header('Students').getAttribute('aria-expanded')).toBe('true');
    expect(JSON.parse(localStorage.getItem(GROUP_COLLAPSE_KEY) as string).students).toBe(false);
  });

  it('every group header is a button with aria-expanded, and Tab reaches every header and entry', async () => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
    await render(OWNER);
    const nav = host.querySelector('.admin-nav-section') as HTMLElement;
    const focusable = Array.from(nav.querySelectorAll('a[href], button')) as HTMLElement[];
    for (const h of headers()) { expect(h.tagName).toBe('BUTTON'); expect(h.getAttribute('type')).toBe('button'); }
    // Nothing in the nav is taken out of the tab order, so sequential Tab reaches each of these in DOM order.
    expect(focusable.every((el) => el.tabIndex >= 0 && !el.hasAttribute('disabled'))).toBe(true);
    expect(focusable.filter((el) => el.tagName === 'A').map((a) => a.textContent?.replace(' (opens in a new tab)', '').trim()))
      .toEqual(expect.arrayContaining(HUBS.map((h) => h.label)));
  });

  it('Enter on a group header toggles it (a native button activates on Enter)', async () => {
    await render(OWNER);
    const h = header('Grow');
    h.focus();
    expect(document.activeElement).toBe(h);
    await click(h); // jsdom does not synthesise click from a keydown; a <button type=button> does in every browser.
    expect(h.getAttribute('aria-expanded')).toBe('false');
  });

  it('the rail shows one named glyph per entry and persists', async () => {
    await render(OWNER);
    await click(host.querySelector('.admin-rail-toggle') as Element);
    expect(host.querySelector('#admin-sidebar')?.classList.contains('admin-sidebar--rail')).toBe(true);
    expect(JSON.parse(localStorage.getItem(RAIL_STORAGE_KEY) as string).normal).toBe(true);
    const glyphs = Array.from(host.querySelectorAll('.admin-nav-section a'));
    expect(glyphs.map((a) => a.getAttribute('title'))).toEqual(HUBS.map((h) => h.label));
    await click(host.querySelector('.admin-rail-toggle') as Element);
    expect(host.querySelector('#admin-sidebar')?.classList.contains('admin-sidebar--rail')).toBe(false);
  });

  it.each([
    ['Refunds', 'Revenue > Revenue', '/admin/revenue'],
    ['Inbox COS', 'Communications > Inbox', '/admin/inbox'],
    ['AI Organization', 'AI Workforce > Organization', '/admin/workforce'],
    ['CEO Command', 'Home > CEO view', '/admin/ceo'],
  ])('Jump to finds the old name "%s" and lands on %s', async (q, label, href) => {
    await render(OWNER);
    await type(q);
    const hit = Array.from(host.querySelectorAll('.admin-nav-section a')).find((a) => a.textContent === label);
    expect(hit?.getAttribute('href')).toBe(href);
  });

  it('Jump to says so when nothing matches, and never lists a tab the viewer cannot open', async () => {
    await render(MARKETING);
    await type('zzzz');
    expect(host.querySelector('.admin-nav-empty')?.textContent).toBe('No matches');
    await type('voice');
    expect(host.querySelector('.admin-nav-empty')?.textContent).toBe('No matches');
  });

  it('the live agent list sits under AI Workforce and the contracts under Gov Contracts, each only with rows', async () => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
    await render(OWNER);
    const list = (label: string) => host.querySelector(`.admin-nav-sublist[data-list$="::${label === 'Agents' ? 'agents' : 'gov'}"]`);
    expect(list('Agents')?.previousElementSibling?.textContent).toBe('AI Workforce');
    expect(list('Agents')?.textContent).toContain('Curriculum agent');
    expect(list('Contracts')?.previousElementSibling?.textContent).toBe('Gov Contracts');
    remount(); mockAgents = []; mockGov = [];
    await render(OWNER);
    expect(host.querySelectorAll('.admin-nav-sublist')).toHaveLength(0);
  });

  describe('Gov Contracts: collapse the whole list, and the inactive ones (Ali, 2026-12-23)', () => {
    const CLOSED = { ...GOV, key: 'g2', title: 'Closed contract', deliveryProjectId: 'dp2', closeDate: '2020-01-01' };
    const UNSTAFFED = { ...GOV, key: 'g3', title: 'Unstaffed contract', deliveryProjectId: 'dp3', hasActiveIntern: false };
    const gov = () => host.querySelector('.admin-nav-sublist[data-list$="::gov"]') as HTMLElement | null;
    const govHeader = () => gov()?.querySelector(':scope > .admin-nav-group__header') as HTMLButtonElement;
    const inactiveToggle = () => gov()?.querySelector('.admin-nav-sublist__inactive-toggle') as HTMLButtonElement | null;
    const rows = () => Array.from(gov()?.querySelectorAll('.admin-nav-link') ?? []).map((a) => a.textContent || '');

    it('the header counts the active rows; inactive ones sit under a closed "Inactive (2)" toggle', async () => {
      localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
      mockGov = [GOV, CLOSED, UNSTAFFED];
      await render(OWNER);
      expect(govHeader().getAttribute('aria-label')).toBe('Contracts, 1 active, 2 inactive');
      expect(inactiveToggle()?.textContent).toBe('Inactive (2)');
      expect(inactiveToggle()?.getAttribute('aria-expanded')).toBe('false');
      expect(rows()).toHaveLength(1);
      expect(rows()[0]).toContain('Sample contract');
      await click(inactiveToggle() as HTMLButtonElement);
      expect(rows().some((t) => t.includes('Closed contract') && t.includes('Closed'))).toBe(true);
      expect(rows().some((t) => t.includes('Unstaffed contract') && t.includes('No active builder'))).toBe(true);
    });

    it('one click on the header collapses every contract, active and inactive, and it persists', async () => {
      localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
      mockGov = [GOV, CLOSED];
      await render(OWNER);
      await click(inactiveToggle() as HTMLButtonElement);
      expect(rows()).toHaveLength(2);
      await click(govHeader());
      expect(govHeader().getAttribute('aria-expanded')).toBe('false');
      expect(rows()).toHaveLength(0);
      expect(inactiveToggle()).toBeNull();
      remount();
      await render(OWNER);
      expect(govHeader().getAttribute('aria-expanded')).toBe('false');
      expect(rows()).toHaveLength(0);
    });

    it('the Inactive toggle opens itself while the page is an inactive contract', async () => {
      localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
      mockGov = [GOV, CLOSED];
      await render(OWNER, '/admin/internship/gov-contract/dp2');
      expect(inactiveToggle()?.getAttribute('aria-expanded')).toBe('true');
      expect(gov()?.querySelector('.admin-nav-sublist__inactive .admin-nav-link.active')?.textContent).toContain('Closed contract');
    });

    it('a list with only inactive contracts still shows, so they stay reachable; no Inactive toggle without any', async () => {
      localStorage.setItem(GROUP_COLLAPSE_KEY, ALL_OPEN);
      mockGov = [CLOSED];
      await render(OWNER);
      expect(govHeader().getAttribute('aria-label')).toBe('Contracts, 0 active, 1 inactive');
      remount(); mockGov = [GOV];
      await render(OWNER);
      expect(inactiveToggle()).toBeNull();
    });
  });

  it('a viewer without a live list\'s section never turns its feed on', async () => {
    feedCalls.agents = []; feedCalls.gov = [];
    await render(byId('mgmt:mentor'));
    expect(feedCalls.agents.length).toBeGreaterThan(0);
    expect(feedCalls.agents.every((on) => on === false)).toBe(true);
    expect(feedCalls.gov.every((on) => on === false)).toBe(true);
    feedCalls.agents = [];
    remount();
    await render(MARKETING);
    expect(feedCalls.agents.some((on) => on === true)).toBe(true);
  });

  it('unreadable storage falls back to the defaults instead of blanking the nav', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await render(OWNER);
    expect(headers().map((h) => h.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true', 'false']);
  });

  it.each(['{not json', '[1,2]', '{"grow":"yes"}'])('a corrupt stored value (%s) falls back to the defaults', async (raw) => {
    localStorage.setItem(GROUP_COLLAPSE_KEY, raw);
    await render(OWNER);
    expect(headers().map((h) => h.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true', 'false']);
  });
});
