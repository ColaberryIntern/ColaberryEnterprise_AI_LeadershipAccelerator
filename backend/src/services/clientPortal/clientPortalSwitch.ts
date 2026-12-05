/**
 * The per-client portal switch (EP1.1). Off by default; Ali opens it per client at milestone M3.
 *
 * `setPortalEnabled` is an upsert on the company's single client_portals row, so pressing it twice
 * leaves one row in the requested state. `portalStatusFor` answers the signed-in client's page:
 * `enabled: false` (render today's /ai-project page) for anyone not in a company, any company with
 * the switch off, or no row at all.
 */
import { sequelize } from '../../config/database';
import { EnterpriseIntake } from '../../models';
import { companyOf, portalEnabled, portalRoleOf, type PortalRole } from './clientPortalAccess';
import { companyName } from './clientPortalReads';
import { engagementForOrg, SCREENS_BY_ENGAGEMENT, type Engagement } from '../enterpriseIntake/enterpriseEngagement';

export class PortalSwitchRefused extends Error {
  readonly name = 'PortalSwitchRefused';
  constructor(message: string, readonly status: number) { super(message); }
}

/** Intake id (what the admin page holds) -> its company id. 404 unknown intake, 409 no business account yet. */
export async function orgIdForIntake(intakeId: string): Promise<string> {
  const intake = await EnterpriseIntake.findByPk(intakeId);
  if (!intake) throw new PortalSwitchRefused('Enterprise client not found', 404);
  const orgId = intake.get('org_id') as string | null;
  if (!orgId) throw new PortalSwitchRefused('This client has no business account yet', 409);
  return orgId;
}

export async function setPortalEnabled(orgId: string, enabled: boolean): Promise<{ orgId: string; enabled: boolean }> {
  await sequelize.query(
    `INSERT INTO client_portals (org_id, enabled) VALUES (:orgId, :enabled)
     ON CONFLICT (org_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
    { replacements: { orgId, enabled } },
  );
  return { orgId, enabled: await portalEnabled(orgId) };
}

/** Where the pilot stands, shown on the client's Home. Upsert, so it can be set before the switch is ever opened. */
export async function setPortalStage(orgId: string, stage: string): Promise<{ orgId: string; stage: string }> {
  await sequelize.query(
    `INSERT INTO client_portals (org_id, stage) VALUES (:orgId, :stage)
     ON CONFLICT (org_id) DO UPDATE SET stage = EXCLUDED.stage, updated_at = NOW()`,
    { replacements: { orgId, stage } },
  );
  return { orgId, stage };
}

/** Which page /ai-project draws, and (only when open) what the caller may do there (EP1.5: upload needs contributor). */
export async function portalStatusFor(enrollmentId: string): Promise<{ enabled: boolean; role?: PortalRole; company?: string | null; engagement?: Engagement; screens?: readonly string[] }> {
  const company = await companyOf(enrollmentId);
  if (!company) return { enabled: false };
  if (!(await portalEnabled(company.orgId))) return { enabled: false };
  const [role, name, found] = await Promise.all([portalRoleOf(company.orgId, enrollmentId, company.manages), companyName(company.orgId), engagementForOrg(company.orgId)]);
  // EV1.2: the screens this company signed up for (a company with no intake keeps the full portal).
  const engagement = found || 'build';
  return { enabled: true, role, company: name, engagement, screens: SCREENS_BY_ENGAGEMENT[engagement] }; // company: shown on every screen (EP1.5)
}
