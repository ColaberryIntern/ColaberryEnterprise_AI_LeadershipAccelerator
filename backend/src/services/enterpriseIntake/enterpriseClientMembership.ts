/**
 * enterpriseClientMembership - does this login belong to an Enterprise Client's company? (W47)
 *
 * Ali, 2026-11-29: "skip the training emails for enterprise clients". W46 quieted the signup path,
 * but Reese's account greeting (and its "sent you a message" email) also fires on first sign-in.
 * This is the one question every greeting path asks: is the person the owner or a member of a
 * business account that has a demo-pilot intake linked to it (W38's org_id)?
 *
 * Never throws: a failed lookup answers false, which keeps today's behaviour (the greeting is sent),
 * and is logged with its class.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * EP5.1: the name of the Enterprise Client company this login belongs to (owner or member), or null.
 * The sign-in email uses it to say whose AI project the link opens. Same never-throws rule as below:
 * a failed lookup answers null, which sends today's training sign-in email.
 */
export async function enterpriseClientCompanyOf(enrollmentId: string): Promise<string | null> {
  try {
    const rows = await sequelize.query<{ name: string }>(
      `SELECT o.name FROM organizations o
        WHERE o.id IN (SELECT ei.org_id FROM enterprise_intakes ei WHERE ei.org_id IS NOT NULL)
          AND o.id IN (
            SELECT o2.id FROM organizations o2 WHERE o2.owner_enrollment_id = :e
            UNION
            SELECT m.org_id FROM org_members m WHERE m.enrollment_id = :e
          )
        ORDER BY o.created_at ASC
        LIMIT 1`,
      { replacements: { e: enrollmentId }, type: QueryTypes.SELECT },
    );
    return rows[0]?.name ?? null;
  } catch (err) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'enterprise_client_company_failed',
      outcome: 'partial', error_class: (err as Error)?.name || 'UnknownError', context: { enrollment_id: enrollmentId },
    }));
    return null;
  }
}

export async function belongsToEnterpriseClient(enrollmentId: string): Promise<boolean> {
  try {
    const rows = await sequelize.query<{ hit: number }>(
      `SELECT 1 AS hit FROM enterprise_intakes ei
        WHERE ei.org_id IN (
          SELECT o.id FROM organizations o WHERE o.owner_enrollment_id = :e
          UNION
          SELECT m.org_id FROM org_members m WHERE m.enrollment_id = :e
        )
        LIMIT 1`,
      { replacements: { e: enrollmentId }, type: QueryTypes.SELECT },
    );
    return rows.length > 0;
  } catch (err) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'enterprise_client_membership_failed',
      outcome: 'partial', error_class: (err as Error)?.name || 'UnknownError', context: { enrollment_id: enrollmentId },
    }));
    return false;
  }
}
