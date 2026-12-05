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
  // Maya's outbound approval queue - restored to the sidebar 2026-12-05.
  //
  // WHY IT WENT MISSING. On 2026-11-15 `/admin/outbound-approvals` stopped being a page and
  // became a tab on Maya's agent workspace. A tab has no nav entry, and the fold assumed the
  // reader would reach her workspace from the sidebar - but the sidebar's "Agents" sub-list is
  // fed by the agent FACTORY (useAdminAgentsNav -> GET /api/admin/agent-factory), which lists
  // the builder domains. Maya is not one, so her workspace appeared nowhere. On 2026-12-05 the
  // queue held 802 messages reachable only by typing a URL or knowing a database-generated id.
  //
  // WHY IT IS A FULL-ADMIN LINK RATHER THAN A SECTION LINK. The read is `requireAdmin` (role
  // only, no section), and approving is narrower still (`requireCoryAuthorized`). No section
  // key expresses that, which is exactly what this list is for. isFullAdmin is STRICTER than
  // requireAdmin by its mgmt_role clause, so a scoped staff member who could read the queue
  // will not see the link. That is the safe direction: hiding a link authorizes nothing, while
  // showing one that 403s teaches the reader the page is broken.
  //
  // The path is the stable alias, not `/admin/agents/<id>?tab=outbound`: `ai_agents.id` is
  // database-generated and differs per environment, so an id here would be wrong in two of
  // three. AdminMayaLegacyRedirect resolves it by name at click time.
  { path: '/admin/outbound-approvals', label: 'Outbound approvals', icon: 'mail-check-line' },
];
