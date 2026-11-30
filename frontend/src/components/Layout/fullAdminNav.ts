import type { NavLink } from './adminNav';

/**
 * AB1.4: sidebar links for FULL administrators only.
 *
 * The section model (adminNav.ts) cannot express "full admin": a scoped staff role (mentor, support,
 * platform, ...) also carries admin_users.role 'admin', and any section a link could sit on is also held
 * by some scoped role. So these links are declared apart from NAV_GROUPS / ALL_LINKS (they join no
 * domain and no Campus HQ floor) and are shown by the same rule the backend's requireFullAdmin applies:
 *
 *   admin_users.role is 'admin' or 'super_admin', AND mgmt_role is unset or one of the broad roles.
 *
 * This hides a link; it authorizes nothing. Every write behind these pages is requireFullAdmin on the
 * server. Until /me resolves the links stay HIDDEN (unlike canSection, which is permissive while loading),
 * so a scoped identity never sees one flash.
 */
const ADMIN_ROLES = new Set(['admin', 'super_admin']);
const BROAD_MGMT_ROLES = new Set(['owner', 'admin']); // mirrors authMiddleware.ts BROAD_MGMT_ROLES

export function isFullAdmin(who: { adminRole: string | null; mgmtRole: string | null; meLoaded: boolean }): boolean {
  if (!who.meLoaded || !who.adminRole || !ADMIN_ROLES.has(who.adminRole)) return false;
  return who.mgmtRole === null || BROAD_MGMT_ROLES.has(who.mgmtRole);
}

export const FULL_ADMIN_LINKS: readonly NavLink[] = [
  { path: '/admin/voice-studio', label: 'Voice Studio', icon: 'phone-line' },
];
