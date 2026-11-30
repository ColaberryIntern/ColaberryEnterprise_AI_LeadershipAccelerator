/**
 * Feedback and issues, the client's one write (EP2.5): report an issue. It gets the company's next #number and is
 * visible to the client (they reported it). Idempotent on client_key: a double click or a retry files one report.
 *
 * Concurrency: the number is MAX+1 inside one INSERT; two colleagues reporting at the same moment can take the same
 * number, which the UNIQUE (org_id, number) index refuses. That one case is retried, at most NUMBER_RETRIES times,
 * then a 409 asks them to try again. Nothing else is retried.
 */
import { z } from 'zod';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientIssue } from '../../models';
import { ISSUE_SEVERITIES } from '../../db/clientPortalTableSpecs';
import { IssueRefused, NUMBER_RETRIES } from './issueShared';

const text = (max: number) => z.string().trim().min(1).max(max);
export const reportSchema = z.object({
  title: text(200),
  detail: z.string().trim().max(4000).nullable().optional(),
  severity: z.enum(ISSUE_SEVERITIES).default('medium'),
  clientKey: text(64),
}).strict();

const isNumberClash = (err: unknown) => err instanceof UniqueConstraintError && JSON.stringify((err as UniqueConstraintError).fields ?? {}).includes('number');

async function insertReport(orgId: string, me: string, input: z.infer<typeof reportSchema>): Promise<Array<{ id: string; number: number }>> {
  return sequelize.query<{ id: string; number: number }>(
    `INSERT INTO client_issues (org_id, client_visible, client_key, number, title, detail, severity, reported_by_enrollment_id)
     SELECT :orgId, true, :clientKey, COALESCE(MAX(number), 0) + 1, :title, :detail, :severity, :me FROM client_issues WHERE org_id = :orgId
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING
     RETURNING id, number`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientKey: input.clientKey, title: input.title, detail: input.detail ?? null, severity: input.severity, me } },
  );
}

export async function reportIssue(orgId: string, me: string, input: z.infer<typeof reportSchema>): Promise<{ id: string; number: number; created: boolean }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const rows = await insertReport(orgId, me, input);
      if (rows.length) return { id: rows[0].id, number: rows[0].number, created: true };
      break; // same key: the first report stands
    } catch (err) {
      if (!isNumberClash(err) || attempt >= NUMBER_RETRIES) {
        if (isNumberClash(err)) throw new IssueRefused('Several reports arrived at once. Please send it again.', 409);
        throw err;
      }
    }
  }
  const first = await ClientIssue.findOne({ where: { org_id: orgId, client_key: input.clientKey } });
  if (!first) throw new IssueRefused('Report not found', 404);
  return { id: first.get('id') as string, number: first.get('number') as number, created: false };
}
