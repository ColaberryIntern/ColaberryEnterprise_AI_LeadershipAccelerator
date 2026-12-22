import { sectionForPath, API_ENFORCED_PATHS, UNIVERSAL_ADMIN_PATHS } from './Layout/adminNav';

/**
 * The route decision ProtectedRoute makes once /me has resolved, as a pure function (AN1.2, moved out of the
 * component unchanged so the frozen access snapshot can test it for every identity without a DOM).
 *
 *   universal: an account page every admin reaches (UNIVERSAL_ADMIN_PATHS)
 *   api:       the API decides, because one section key cannot express the scope (API_ENFORCED_PATHS)
 *   allowed / denied: `section ? canSection(section) : !isScopedRep`, where a path with no section admits every
 *              identity except a plain sales login
 */
export type AdminRouteVerdict = 'universal' | 'api' | 'allowed' | 'denied';

export interface RouteIdentity {
  canSection: (section: string) => boolean;
  adminRole: string | null;
  mgmtRole: string | null;
}

export function adminRouteVerdict(pathname: string, who: RouteIdentity): AdminRouteVerdict {
  if (UNIVERSAL_ADMIN_PATHS.includes(pathname)) return 'universal';
  if (API_ENFORCED_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'))) return 'api';
  const section = sectionForPath(pathname);
  const isScopedRep = who.adminRole === 'sales' && !who.mgmtRole;
  const allowed = section ? who.canSection(section) : !isScopedRep;
  return allowed ? 'allowed' : 'denied';
}
