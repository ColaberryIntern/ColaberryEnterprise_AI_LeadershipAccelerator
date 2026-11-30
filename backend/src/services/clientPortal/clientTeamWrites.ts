/**
 * Enterprise Client Portal team writes for the client (EP1.7): invite a colleague with a role, and ask
 * Colaberry for access to a system. Writes only; every write uses the session company.
 *
 * Invite: reuses the business-account invite (orgService.inviteMembers): idempotent by email, one invite
 * email on first invite only, quiet for Enterprise Clients (no training emails), and the email carries a
 * sign-in link, never a password. The portal role is recorded once (a repeat invite keeps the first role; staff
 * change roles on the admin page). Owners and managers are always admin and need no row.
 * Access request: idempotent on (company, client_key), so a double click makes one request.
 * Failure modes: invite email failures are already non-fatal inside inviteMembers (logged there); a database
 * error propagates (500); bad input is rejected by the route's Zod schema (400).
 */
import { z } from 'zod';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

export const INVITABLE_ROLES = ['contributor', 'viewer'] as const;
export const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(INVITABLE_ROLES) }).strict();
export const accessRequestSchema = z.object({
  system: z.string().trim().min(1).max(120), detail: z.string().trim().max(2000).nullable().optional(), clientKey: z.string().trim().min(1).max(64).optional(),
}).strict();

export async function inviteColleague(orgId: string, inviterEnrollmentId: string, input: z.infer<typeof inviteSchema>): Promise<{ email: string; role: string }> {
  const { inviteMembers } = await import('../orgService');
  const [member] = await inviteMembers(orgId, inviterEnrollmentId, { emails: [input.email] });
  const enrollmentId = member?.enrollment_id;
  if (enrollmentId) {
    await sequelize.query(
      `INSERT INTO client_members (org_id, client_visible, enrollment_id, portal_role) VALUES (:orgId, true, :enrollmentId, :role)
       ON CONFLICT (org_id, enrollment_id) DO NOTHING`,
      { type: QueryTypes.INSERT, replacements: { orgId, enrollmentId, role: input.role } },
    );
  }
  return { email: input.email, role: input.role };
}

export async function createAccessRequest(orgId: string, enrollmentId: string, input: z.infer<typeof accessRequestSchema>): Promise<{ created: boolean; id: string }> {
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_access_requests (org_id, client_visible, client_key, requested_by_enrollment_id, system, detail)
     VALUES (:orgId, true, :clientKey, :enrollmentId, :system, :detail)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey ?? null, enrollmentId, system: input.system, detail: input.detail ?? null } },
  );
  if (rows.length) return { created: true, id: rows[0].id };
  const existing = await sequelize.query<{ id: string }>('SELECT id FROM client_access_requests WHERE org_id = :orgId AND client_key = :clientKey',
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey ?? null } });
  return { created: false, id: existing[0]?.id ?? '' };
}
