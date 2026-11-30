import React from 'react';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { isFullAdmin, FULL_ADMIN_LINKS } from '../fullAdminNav';
import { ALL_LINKS } from '../adminNav';

// AB1.4: the Voice Studio link is for FULL admins only, by the same rule as the backend's requireFullAdmin.
let mockAuth: Record<string, unknown> = {};
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../useAdminCampusPresence', () => ({ useAdminCampusPresence: () => undefined }));
jest.mock('../useAdminGovContractsNav', () => ({ useAdminGovContractsNav: () => [] }));
jest.mock('../useAdminAgentsNav', () => ({ useAdminAgentsNav: () => [] }));
jest.mock('../../admin/SafeModeBanner', () => () => null);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Every scoped management role defined in backend/src/services/access/mgmtRoles.ts (none is "broad").
const SCOPED = ['curriculum', 'revenue', 'admissions', 'support', 'mentor', 'community_organizer', 'marketing', 'platform', 'executive', 'lead_intake', 'internship_review', 'product_experience'];

describe('isFullAdmin mirrors requireFullAdmin', () => {
  it.each([
    ['a legacy admin (no management role)', { adminRole: 'admin', mgmtRole: null }, true],
    ['a super admin', { adminRole: 'super_admin', mgmtRole: null }, true],
    ['the owner role', { adminRole: 'admin', mgmtRole: 'owner' }, true],
    ['the admin management role', { adminRole: 'admin', mgmtRole: 'admin' }, true],
    ['a sales rep', { adminRole: 'sales', mgmtRole: null }, false],
    ['no admin role', { adminRole: null, mgmtRole: null }, false],
  ])('%s', (_n, who, expected) => expect(isFullAdmin({ ...who, meLoaded: true })).toBe(expected));
  it.each(SCOPED)('scoped role %s is not a full admin', (role) => expect(isFullAdmin({ adminRole: 'admin', mgmtRole: role, meLoaded: true })).toBe(false));
  it('hidden until /me has loaded, even for a legacy admin', () => expect(isFullAdmin({ adminRole: 'admin', mgmtRole: null, meLoaded: false })).toBe(false));
  it('the link joins no section-driven list (no domain, no Campus floor)', () => {
    expect(ALL_LINKS.map((l) => l.path)).not.toContain('/admin/voice-studio');
    expect(FULL_ADMIN_LINKS.map((l) => l.path)).toEqual(['/admin/voice-studio']);
  });
});

describe('the admin sidebar', () => {
  let root: Root; let host: HTMLDivElement;
  beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  const renderAs = async (who: { adminRole: string | null; mgmtRole: string | null }, sections: string[]) => {
    mockAuth = { ...who, meLoaded: true, logout: jest.fn(), hasPortalAccount: false, sections, canSection: (s: string) => sections.includes(s) };
    const { default: AdminLayout } = await import('../AdminLayout');
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/admin/dashboard']}><Routes><Route path="/admin/*" element={<AdminLayout />} /></Routes></MemoryRouter>);
    });
    return Array.from(host.querySelectorAll('a')).some((a) => a.getAttribute('href') === '/admin/voice-studio');
  };

  it('shows Voice Studio to a full admin', async () => {
    expect(await renderAs({ adminRole: 'admin', mgmtRole: 'owner' }, ['dashboard', 'system'])).toBe(true);
  });
  it('hides it from scoped staff, including a role that holds the system section', async () => {
    expect(await renderAs({ adminRole: 'admin', mgmtRole: 'mentor' }, ['dashboard', 'career_review'])).toBe(false);
    expect(await renderAs({ adminRole: 'admin', mgmtRole: 'platform' }, ['dashboard', 'system'])).toBe(false);
  });
});
