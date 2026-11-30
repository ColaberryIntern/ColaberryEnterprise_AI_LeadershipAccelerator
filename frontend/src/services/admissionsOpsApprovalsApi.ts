import api from '../utils/api';

/** The Approvals queue (AO5.3). Mirrors backend routes/admin/admissionsOpsApprovalsRoutes.ts and the decide route in
 *  admissionsOpsAgentRoutes.ts. Its own module so screens and tests that mock admissionsOpsApi are not affected. */
export type ApprovalStatus = 'open' | 'approved' | 'held';
export interface ApprovalItem {
  id: string; created_at: string; level: number; action: string; kind: string; screen: string; channel: string | null;
  what: string; why: string | null; draft: string | null; records: Array<{ system: string; ref: string; href: string | null }>;
  prepared_by_kind: string; prepared_by: string; on_behalf_of: string;
  status: ApprovalStatus; decided_by: string | null; decided_at: string | null;
  copy_text: string | null; deep_link: string | null;
}

export async function listApprovals(status: ApprovalStatus): Promise<ApprovalItem[]> {
  return (await api.get<{ items: ApprovalItem[] }>('/api/admin/admissions-ops/approvals', { params: { status } })).data.items;
}
export interface DecideOut { status: 'decided'; approval_id: string; decision: 'approved' | 'held'; decided_by: string; already: boolean }
export async function decideApproval(id: string, decision: 'approve' | 'hold'): Promise<DecideOut> {
  return (await api.post<DecideOut>(`/api/admin/admissions-ops/approvals/${encodeURIComponent(id)}/decide`, { decision })).data;
}
