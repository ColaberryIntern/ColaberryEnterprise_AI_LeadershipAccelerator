/**
 * Staff side of Team and access (EP1.7): the client's people with their portal role, who on our side works
 * with the client (account lead, delivery lead, sponsor; shown to the client only when ticked), and the client's
 * access requests with their status. Every write is scoped to the company; anything else is 404.
 *
 * Roles: staff set a colleague's portal role (admin, contributor, viewer). The owner and roster managers are
 * always admin and cannot be changed here (400), so a client can never be locked out of their own portal.
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { AdminUser, ClientMember, ClientTeamMember, ClientAccessRequest } from '../../models';
import { PORTAL_ROLES, TEAM_ROLES, ACCESS_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead, companyRoster } from './clientPortalReads';

export const roleBody = z.object({ portalRole: z.enum(PORTAL_ROLES) }).strict();
export const assignBody = z.object({ adminUserId: z.string().uuid(), role: z.enum(TEAM_ROLES), clientVisible: z.boolean().default(false) }).strict();
export const accessUpdateBody = z.object({ status: z.enum(ACCESS_STATUSES).optional(), clientVisible: z.boolean().optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to change');

export class TeamRefused extends Error {
  readonly name = 'TeamRefused';
  constructor(message: string, readonly status: number) { super(message); }
}

const v = (m: Model, k: string) => m.get(k) as never;

export async function teamOverview(orgId: string) {
  const [roster, roleRows, ours, requests, staff] = await Promise.all([
    companyRoster(orgId), staffRead(ClientMember, orgId), staffRead(ClientTeamMember, orgId, {}, { order: [['created_at', 'ASC']] }),
    staffRead(ClientAccessRequest, orgId, {}, { order: [['created_at', 'DESC']] }),
    AdminUser.findAll({ where: { is_ai_operated: false }, attributes: ['id', 'display_name', 'email'], order: [['display_name', 'ASC']] }),
  ]);
  const roles = new Map(roleRows.map((r) => [v(r, 'enrollment_id') as string, v(r, 'portal_role') as string]));
  const name = new Map(staff.map((s) => [s.id as string, (s.display_name as string) || (s.email as string)]));
  return {
    people: roster.map((p) => ({ ...p, role: p.manages ? 'admin' : roles.get(p.enrollmentId) || 'viewer', locked: p.manages })),
    ours: ours.map((r) => ({ id: v(r, 'id'), adminUserId: v(r, 'admin_user_id'), name: name.get(v(r, 'admin_user_id')) || 'Unknown', role: v(r, 'role'), clientVisible: v(r, 'client_visible') })),
    accessRequests: requests.map((r) => ({ id: v(r, 'id'), system: v(r, 'system'), detail: v(r, 'detail'), status: v(r, 'status'), clientVisible: v(r, 'client_visible') })),
    staff: staff.map((s) => ({ id: s.id as string, name: name.get(s.id as string) as string })),
  };
}

export async function setMemberRole(orgId: string, enrollmentId: string, portalRole: string): Promise<{ enrollmentId: string; portalRole: string }> {
  const person = (await companyRoster(orgId)).find((p) => p.enrollmentId === enrollmentId);
  if (!person) throw new TeamRefused('That person is not on this client\'s team', 404);
  if (person.manages) throw new TeamRefused('The owner and managers are always admin', 400);
  await sequelize.query(
    `INSERT INTO client_members (org_id, client_visible, enrollment_id, portal_role) VALUES (:orgId, true, :enrollmentId, :portalRole)
     ON CONFLICT (org_id, enrollment_id) DO UPDATE SET portal_role = EXCLUDED.portal_role, updated_at = NOW()`,
    { type: QueryTypes.INSERT, replacements: { orgId, enrollmentId, portalRole } },
  );
  return { enrollmentId, portalRole };
}

export async function assignOurTeam(orgId: string, input: z.infer<typeof assignBody>): Promise<{ adminUserId: string; role: string }> {
  if (!(await AdminUser.findByPk(input.adminUserId, { attributes: ['id'] }))) throw new TeamRefused('Staff member not found', 404);
  await sequelize.query(
    `INSERT INTO client_team (org_id, client_visible, admin_user_id, role) VALUES (:orgId, :visible, :adminUserId, :role)
     ON CONFLICT (org_id, admin_user_id) DO UPDATE SET role = EXCLUDED.role, client_visible = EXCLUDED.client_visible, updated_at = NOW()`,
    { type: QueryTypes.INSERT, replacements: { orgId, visible: input.clientVisible, adminUserId: input.adminUserId, role: input.role } },
  );
  return { adminUserId: input.adminUserId, role: input.role };
}

export async function removeOurTeam(orgId: string, id: string): Promise<void> {
  if ((await ClientTeamMember.destroy({ where: { id, org_id: orgId } })) === 0) throw new TeamRefused('Not found', 404);
}

export async function updateAccessRequest(orgId: string, id: string, patch: z.infer<typeof accessUpdateBody>): Promise<{ id: string }> {
  const row = await ClientAccessRequest.findOne({ where: { id, org_id: orgId } });
  if (!row) throw new TeamRefused('Access request not found', 404);
  await row.update({ ...(patch.status ? { status: patch.status } : {}), ...(patch.clientVisible !== undefined ? { client_visible: patch.clientVisible } : {}), updated_at: new Date() });
  return { id };
}
