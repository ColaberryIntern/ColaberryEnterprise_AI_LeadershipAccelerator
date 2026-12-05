/**
 * Who may use the Enterprise Client Portal, and as what (EP1.1).
 *
 * The company always comes from the signed-in enrollment, never from a request parameter, so a caller
 * can only ever reach their own company. A caller belongs to a company when they own it
 * (organizations.owner_enrollment_id) or are on its roster (org_members, any role). Owners and
 * roster managers are always portal `admin`; everyone else takes their client_members.portal_role,
 * or `viewer` when staff have not set one.
 *
 * Failure modes handled: no session (401), signed in but in no company (403), company's portal switch
 * off or never set (404, so the portal's existence is not revealed before Ali opens it at M3),
 * database error (passed to the error handler as a 500, never swallowed).
 */
import type { Request, Response, NextFunction } from 'express';
import { Organization, OrgMember, ClientPortal, ClientMember } from '../../models';
import type { PORTAL_ROLES } from '../../db/clientPortalTableSpecs';

export type PortalRole = (typeof PORTAL_ROLES)[number];
export interface ClientPortalContext { orgId: string; portalRole: PortalRole }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      clientPortal?: ClientPortalContext;
    }
  }
}

/** The company an enrollment belongs to and whether they manage it, or null. Owned company first (oldest). */
export async function companyOf(enrollmentId: string): Promise<{ orgId: string; manages: boolean } | null> {
  const owned = await Organization.findOne({ where: { owner_enrollment_id: enrollmentId }, order: [['created_at', 'ASC']] });
  if (owned) return { orgId: owned.id, manages: true };
  const membership = await OrgMember.findOne({ where: { enrollment_id: enrollmentId }, order: [['created_at', 'ASC']] });
  if (!membership) return null;
  return { orgId: membership.org_id, manages: membership.role === 'manager' };
}

/** Is the per-client portal switch on for this company? A company with no row is off. */
export async function portalEnabled(orgId: string): Promise<boolean> {
  const row = await ClientPortal.findByPk(orgId);
  return row?.get('enabled') === true;
}

/** Where the company's pilot stands (set by staff on the switch row); 'discover' when unset. */
export async function portalStage(orgId: string): Promise<string> {
  const row = await ClientPortal.findByPk(orgId);
  return (row?.get('stage') as string | undefined) || 'discover';
}

/** The caller's portal role: owners and managers are admin; others their stored role, else viewer. */
export async function portalRoleOf(orgId: string, enrollmentId: string, manages: boolean): Promise<PortalRole> {
  if (manages) return 'admin';
  const member = await ClientMember.findOne({ where: { org_id: orgId, enrollment_id: enrollmentId } });
  return (member?.get('portal_role') as PortalRole | undefined) || 'viewer';
}

/** Runs after requireParticipant. Sets req.clientPortal, or answers 401 / 403 / 404. */
export async function requireClientPortal(req: Request, res: Response, next: NextFunction): Promise<void> {
  const enrollmentId = req.participant?.sub;
  if (!enrollmentId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const company = await companyOf(enrollmentId);
    if (!company) {
      res.status(403).json({ error: 'Your account is not part of a client company' });
      return;
    }
    if (!(await portalEnabled(company.orgId))) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    req.clientPortal = { orgId: company.orgId, portalRole: await portalRoleOf(company.orgId, enrollmentId, company.manages) };
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * EV1.2 (Ali Q3 A): a screen the company's engagement does not include is not there at all, so its routes answer 404,
 * not just a hidden link. Runs after requireClientPortal.
 */
export function requirePortalScreen(screen: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { screensForOrg } = await import('../enterpriseIntake/enterpriseEngagement');
      if (!req.clientPortal || !(await screensForOrg(req.clientPortal.orgId)).includes(screen)) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

const RANK: Record<PortalRole, number> = { viewer: 0, contributor: 1, admin: 2 };

/** Route guard for actions that need at least `min` (viewer < contributor < admin). 403 below it. */
export function requirePortalRole(min: PortalRole) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const role = req.clientPortal?.portalRole;
    if (!role || RANK[role] < RANK[min]) {
      res.status(403).json({ error: 'Your role cannot do this' });
      return;
    }
    next();
  };
}
