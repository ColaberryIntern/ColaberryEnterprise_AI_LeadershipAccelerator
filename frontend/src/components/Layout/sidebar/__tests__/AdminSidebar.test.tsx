import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NAV_GROUPS, visibleNavGroups } from '../../adminNav';
import { RAIL_STORAGE_KEY } from '../../adminNavRail';
import { COLLAPSE_KEY } from '../useSidebarPrefs';

// AN1.1: the sidebar moved out of AdminLayout into sidebar/. These render the real AdminLayout so the split is
// checked end to end: who sees which groups, collapse and rail persistence, sub-lists, search and storage faults.
let mockAuth: Record<string, unknown> = {};
let mockAgents: unknown[] = [];
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../useAdminCampusPresence', () => ({ useAdminCampusPresence: () => undefined }));
jest.mock('../../useAdminGovContractsNav', () => ({ ...jest.requireActual('../../useAdminGovContractsNav'), useAdminGovContractsNav: () => [] }));
// Only the fetching hook is faked; the pure entry mapping (adminAgentNavEntries) stays real.
jest.mock('../../useAdminAgentsNav', () => ({ ...jest.requireActual('../../useAdminAgentsNav'), useAdminAgentsNav: (on: boolean) => (on ? mockAgents : []) }));
jest.mock('../../../admin/SafeModeBanner', () => () => null);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AGENT = { domainKey: 'curriculum', title: 'Curriculum agent', managerEmail: null, intendedBuilder: 'Builder A', intendedBuilderState: null,
  agentId: 'a1', built: true, studentProjectId: 'p1', repoUrl: null, repoConnected: false, stories: 0, storiesVerified: 0, releases: 0 };
const OWNER = { who: { adminRole: 'super_admin', mgmtRole: 'owner' }, sections: Array.from(new Set(NAV_GROUPS.flatMap((g) => [g.section, ...g.links.map((l) => l.section).filter(Boolean) as string[]]).concat(['dashboard', 'agents', 'gov_contracts']))) };
const MARKETING = { who: { adminRole: 'admin', mgmtRole: 'marketing' }, sections: ['dashboard', 'campaigns', 'agents'] };
const SUPPORT = { who: { adminRole: 'admin', mgmtRole: 'support' }, sections: ['students', 'support'] };

describe('the admin sidebar after the AN1.1 split', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => { localStorage.clear(); mockAgents = [AGENT]; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); jest.restoreAllMocks(); });

  const render = async (p: { who: Record<string, unknown>; sections: string[] }, path = '/admin/dashboard') => {
    mockAuth = { ...p.who, meLoaded: true, meFallback: null, retryMe: jest.fn(), logout: jest.fn(), hasPortalAccount: false, sections: p.sections, canSection: (s: string) => p.sections.includes(s) };
    const { default: AdminLayout } = await import('../../AdminLayout');
    await act(async () => {
      root.render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/admin/*" element={<AdminLayout />} /></Routes></MemoryRouter>);
    });
  };
  const headers = () => Array.from(host.querySelectorAll('.admin-nav-section > .admin-nav-group > .admin-nav-group__header')) as HTMLButtonElement[];
  const headerLabels = () => headers().map((b) => b.textContent);
  const expectedGroups = (sections: string[], withAgents: boolean) => visibleNavGroups((s) => sections.includes(s),
    (sl) => withAgents && sl.source === 'agents' && sections.includes(sl.section)).map((g) => g.label);
  const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); };

  it.each([['owner', OWNER], ['a scoped marketing role with agents', MARKETING], ['support', SUPPORT]])(
    '%s sees exactly the groups visibleNavGroups allows', async (_n, who) => {
      await render(who);
      expect(headerLabels()).toEqual(expectedGroups(who.sections, true));
    });

  it('support never sees a group outside its sections', async () => {
    await render(SUPPORT);
    const owner = expectedGroups(OWNER.sections, true);
    expect(headerLabels().length).toBeLessThan(owner.length);
  });

  it('a collapse choice persists across a remount under the unchanged key', async () => {
    await render(OWNER);
    const first = headers()[0];
    const before = first.getAttribute('aria-expanded');
    await click(first);
    expect(first.getAttribute('aria-expanded')).not.toBe(before);
    const stored = JSON.parse(localStorage.getItem(COLLAPSE_KEY) as string);
    expect(stored[first.textContent as string]).toBe(before === 'true');
    act(() => root.unmount()); root = createRoot(host);
    await render(OWNER);
    expect(headers()[0].getAttribute('aria-expanded')).toBe(before === 'true' ? 'false' : 'true');
  });

  it('toggling a group twice is a no-op on screen and in storage (idempotent)', async () => {
    await render(OWNER);
    const h = headers()[1];
    const start = h.getAttribute('aria-expanded');
    await click(h); await click(h);
    expect(h.getAttribute('aria-expanded')).toBe(start);
    expect(JSON.parse(localStorage.getItem(COLLAPSE_KEY) as string)[h.textContent as string]).toBe(start !== 'true');
  });

  it('the group holding the current route opens itself', async () => {
    const g = NAV_GROUPS.find((x) => x.label && x.links.length > 0) as (typeof NAV_GROUPS)[number];
    await render(OWNER, g.links[0].path);
    const h = headers().find((b) => b.textContent === g.label) as HTMLButtonElement;
    expect(h.getAttribute('aria-expanded')).toBe('true');
  });

  it('the rail toggles, persists, and keeps every glyph named', async () => {
    await render(OWNER);
    await click(host.querySelector('.admin-rail-toggle') as Element);
    expect(host.querySelector('#admin-sidebar')?.classList.contains('admin-sidebar--rail')).toBe(true);
    expect(JSON.parse(localStorage.getItem(RAIL_STORAGE_KEY) as string).normal).toBe(true);
    const glyphs = Array.from(host.querySelectorAll('.admin-nav-section a'));
    expect(glyphs.length).toBeGreaterThan(0);
    glyphs.forEach((a) => expect((a.textContent || '').trim().length).toBeGreaterThan(0));
    await click(host.querySelector('.admin-rail-toggle') as Element);
    expect(host.querySelector('#admin-sidebar')?.classList.contains('admin-sidebar--rail')).toBe(false);
  });

  it('the live agent sub-list appears for an agents holder and not without its feed', async () => {
    localStorage.setItem(COLLAPSE_KEY, '{}');
    await render(MARKETING);
    expect(host.textContent).toContain('Curriculum agent');
    act(() => root.unmount()); root = createRoot(host);
    mockAgents = [];
    await render(MARKETING);
    expect(host.textContent).not.toContain('Curriculum agent');
  });

  it('search lists matches and says so when there are none', async () => {
    await render(OWNER);
    const input = host.querySelector('.admin-nav-search__input') as HTMLInputElement;
    const type = async (v: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('zzzz');
    expect(host.querySelector('.admin-nav-empty')?.textContent).toBe('No matches');
    await type('dash');
    expect(host.querySelectorAll('.admin-nav-section a').length).toBeGreaterThan(0);
  });

  it('unreadable storage falls back to the defaults instead of blanking the nav', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await render(OWNER);
    expect(headerLabels()).toEqual(expectedGroups(OWNER.sections, true));
  });

  it('a corrupt collapse value falls back to every group collapsed', async () => {
    localStorage.setItem(COLLAPSE_KEY, '{not json');
    await render(OWNER);
    expect(headers().every((h) => h.getAttribute('aria-expanded') === 'false')).toBe(true);
  });
});
