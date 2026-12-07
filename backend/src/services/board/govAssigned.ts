import { DELIVERY_ROLES } from '../../modules/delivery/deliveryRoles';

/**
 * SW5.5 (CC-20261205-sch1; Ali, 2026-12-07: "in Enterprise, I should only see the Gov contract and/or AI Agents / projects
 * that I am assigned"). Membership is not assignment: Ali is a qa_reviewer on every gov contract, so "My gov contracts" listed
 * all of them. A contract is ASSIGNED to someone only through a role that does the work: owner, lead, architect, builder or
 * associate builder. Reviewer, mentor, client and observer memberships still grant access (requireGovProjectAccess, Briefs,
 * needs) exactly as before; they just do not put the contract on that person's own list.
 *
 * Read only. Failure: a database error propagates, and the route answers 500 as it already does for /gov/work.
 */
export const ASSIGNED_ROLES: readonly string[] = [
  DELIVERY_ROLES.DELIVERY_OWNER, DELIVERY_ROLES.DELIVERY_LEAD, DELIVERY_ROLES.ARCHITECT, DELIVERY_ROLES.BUILDER, DELIVERY_ROLES.ASSOCIATE_BUILDER,
];

export interface MembershipRow { delivery_project_id: string; delivery_role: string }

/** The subset of `projectIds` this person is assigned to work on. Pure over the membership rows. */
export function assignedOf(projectIds: readonly string[], rows: readonly MembershipRow[]): string[] {
  const mine = new Set(rows.filter((r) => ASSIGNED_ROLES.includes(r.delivery_role)).map((r) => String(r.delivery_project_id)));
  return projectIds.filter((id) => mine.has(id));
}

/** The person's active memberships on these projects, read by their primary email. */
export async function assignedGovProjects(email: string, projectIds: readonly string[]): Promise<string[]> {
  if (!projectIds.length) return [];
  const { default: PlatformIdentity } = await import('../../models/PlatformIdentity');
  const { default: DeliveryProjectMember } = await import('../../models/DeliveryProjectMember');
  const identity: any = await PlatformIdentity.findOne({ where: { primary_email: email }, attributes: ['id'] });
  if (!identity) return [];
  const rows: any[] = await DeliveryProjectMember.findAll({
    where: { platform_identity_id: identity.id, status: 'active', delivery_project_id: [...projectIds] },
    attributes: ['delivery_project_id', 'delivery_role'],
  });
  return assignedOf(projectIds, rows.map((r) => ({ delivery_project_id: String(r.delivery_project_id), delivery_role: String(r.delivery_role) })));
}
