import portalApi from '../utils/portalApi';

/**
 * EP2.5 Feedback and issues, client side. The company and the person always come from the signed-in session on the
 * server. A report carries a key so a double click (or a retry) files one report.
 */
export type IssueStatus = 'new' | 'planned' | 'in_progress' | 'fixed' | 'wont_fix';
export type IssueSeverity = 'low' | 'medium' | 'high';
export interface ClientIssueView {
  id: string; number: number; title: string; detail: string | null; severity: IssueSeverity; status: IssueStatus;
  reportedBy: string | null; reportedAt: string | null; updatedAt: string | null;
  notes: Array<{ id: string; body: string; at: string | null }>;
}
export interface ClientIssuesScreen { issues: ClientIssueView[]; canReport: boolean }

const I = '/api/portal/client/issues';

export async function getIssues(): Promise<ClientIssuesScreen> {
  const { data } = await portalApi.get<ClientIssuesScreen>(I);
  return { issues: Array.isArray(data?.issues) ? data.issues : [], canReport: data?.canReport === true };
}

export async function reportIssue(title: string, detail: string | null, severity: IssueSeverity, clientKey: string): Promise<{ number: number }> {
  const { data } = await portalApi.post<{ number: number }>(I, { title, detail, severity, clientKey });
  return { number: data.number };
}
