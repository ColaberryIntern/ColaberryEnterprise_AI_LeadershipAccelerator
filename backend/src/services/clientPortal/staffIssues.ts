/**
 * Staff side of Feedback and issues (EP2.5): /api/admin/enterprise-clients/:id/portal/issues.
 * Staff see every report with every note, move the status (the client sees the new status at once), and add a note
 * that is either client-visible or internal (keyed: a double click adds one note; an internal note never reaches the
 * client because the client screen reads notes through the wall).
 */
import { z } from 'zod';
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientIssue, ClientIssueNote } from '../../models';
import { ISSUE_STATUSES } from '../../db/clientPortalTableSpecs';
import { staffRead, companyRoster, staffDisplayNames } from './clientPortalReads';
import { IssueRefused, issueTime } from './issueShared';

const text = (max: number) => z.string().trim().min(1).max(max);
export const statusBody = z.object({ status: z.enum(ISSUE_STATUSES) }).strict();
export const noteBody = z.object({ body: text(4000), clientVisible: z.boolean(), clientKey: text(64) }).strict();

export interface StaffIssue {
  id: string; number: number; title: string; detail: string | null; severity: string; status: string; reportedBy: string | null; reportedAt: string | null;
  notes: Array<{ id: string; body: string; clientVisible: boolean; author: string; at: string | null }>;
}

const v = (m: Model, k: string) => m.get(k) as never;

export async function listIssues(orgId: string): Promise<StaffIssue[]> {
  const issues = await staffRead(ClientIssue, orgId, {}, { order: [['number', 'DESC']] });
  const notes = issues.length ? await staffRead(ClientIssueNote, orgId, { issue_id: issues.map((i) => v(i, 'id')) }, { order: [['created_at', 'ASC']] }) : [];
  const adminIds = Array.from(new Set(notes.map((n) => v(n, 'author_admin_id') as string | null).filter((x): x is string => Boolean(x))));
  const [roster, staff] = await Promise.all([companyRoster(orgId), staffDisplayNames(adminIds)]);
  const names = new Map(roster.map((p) => [p.enrollmentId, p.name]));
  return issues.map((i) => ({
    id: v(i, 'id'), number: v(i, 'number'), title: v(i, 'title'), detail: v(i, 'detail'), severity: v(i, 'severity'), status: v(i, 'status'),
    reportedBy: v(i, 'reported_by_enrollment_id') ? names.get(v(i, 'reported_by_enrollment_id')) || 'Client' : null, reportedAt: issueTime(i.get('created_at')),
    notes: notes.filter((n) => v(n, 'issue_id') === v(i, 'id')).map((n) => ({
      id: v(n, 'id'), body: v(n, 'body'), clientVisible: v(n, 'client_visible'), author: staff.get(v(n, 'author_admin_id')) || 'Colaberry team', at: issueTime(n.get('created_at')),
    })),
  }));
}

export async function setIssueStatus(orgId: string, id: string, status: z.infer<typeof statusBody>['status']): Promise<{ id: string; status: string }> {
  const [n] = await ClientIssue.update({ status, updated_at: new Date() }, { where: { id, org_id: orgId } });
  if (n === 0) throw new IssueRefused('Issue not found', 404);
  return { id, status };
}

export async function addIssueNote(orgId: string, issueId: string, adminId: string | null, input: z.infer<typeof noteBody>): Promise<{ id: string; created: boolean }> {
  const issue = await ClientIssue.findOne({ where: { id: issueId, org_id: orgId } });
  if (!issue) throw new IssueRefused('Issue not found', 404);
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO client_issue_notes (org_id, client_visible, client_key, issue_id, body, author_admin_id)
     VALUES (:orgId, :clientVisible, :clientKey, :issueId, :body, :adminId)
     ON CONFLICT (org_id, client_key) WHERE client_key IS NOT NULL DO NOTHING RETURNING id`,
    { type: QueryTypes.SELECT, replacements: { orgId, clientVisible: input.clientVisible, clientKey: input.clientKey, issueId, body: input.body, adminId } },
  );
  if (rows.length) {
    // A client-visible note is news on the issue: its "updated" time moves so the client's list shows it as recent.
    // An INTERNAL note must not move it, or the client would see activity they cannot read.
    if (input.clientVisible) await ClientIssue.update({ updated_at: new Date() }, { where: { id: issueId, org_id: orgId } });
    return { id: rows[0].id, created: true };
  }
  const first = await ClientIssueNote.findOne({ where: { org_id: orgId, client_key: input.clientKey } });
  if (!first) throw new IssueRefused('Note not found', 404);
  return { id: v(first, 'id'), created: false };
}
