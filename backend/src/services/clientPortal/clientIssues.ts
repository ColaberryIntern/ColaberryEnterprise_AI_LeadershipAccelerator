/**
 * The client's Feedback and issues screen (EP2.5). Reads only through the wall: their visible issues with the status,
 * and only the notes staff marked client-visible. An internal note never comes back from here.
 */
import type { Model } from 'sequelize';
import { ClientIssue, ClientIssueNote } from '../../models';
import { clientRead, companyRoster } from './clientPortalReads';
import type { PortalRole } from './clientPortalAccess';
import { issueTime } from './issueShared';

export interface ClientIssueView {
  id: string; number: number; title: string; detail: string | null; severity: string; status: string;
  reportedBy: string | null; reportedAt: string | null; updatedAt: string | null;
  notes: Array<{ id: string; body: string; at: string | null }>;
}
export interface ClientIssuesScreen { issues: ClientIssueView[]; canReport: boolean }

const v = (m: Model, k: string) => m.get(k) as never;

export async function clientIssuesScreen(orgId: string, role: PortalRole): Promise<ClientIssuesScreen> {
  const [issues, roster] = await Promise.all([clientRead(ClientIssue, orgId, {}, { order: [['number', 'DESC']] }), companyRoster(orgId)]);
  const notes = issues.length ? await clientRead(ClientIssueNote, orgId, { issue_id: issues.map((i) => v(i, 'id')) }, { order: [['created_at', 'ASC']] }) : [];
  const names = new Map(roster.map((p) => [p.enrollmentId, p.name]));
  return {
    canReport: role !== 'viewer',
    issues: issues.map((i) => {
      const mine = notes.filter((n) => v(n, 'issue_id') === v(i, 'id'));
      const last = [i.get('updated_at'), ...mine.map((n) => n.get('created_at'))].map(issueTime).filter((x): x is string => Boolean(x)).sort().pop() ?? null;
      return {
        id: v(i, 'id'), number: v(i, 'number'), title: v(i, 'title'), detail: v(i, 'detail'), severity: v(i, 'severity'), status: v(i, 'status'),
        reportedBy: v(i, 'reported_by_enrollment_id') ? names.get(v(i, 'reported_by_enrollment_id')) || 'Your team' : 'Colaberry team',
        reportedAt: issueTime(i.get('created_at')), updatedAt: last,
        notes: mine.map((n) => ({ id: v(n, 'id'), body: v(n, 'body'), at: issueTime(n.get('created_at')) })),
      };
    }),
  };
}
