import api from '../utils/api';

/** The Weekly Opportunity Report (AO8.2). Mirrors backend routes/admin/admissionsOpsWeeklyReportRoutes.ts. Its own
 *  module so screens and tests that mock admissionsOpsApi are not affected. Sending creates an Approvals item only. */
export interface WeeklyPayload {
  week: { key: string; label: string; start: string; end: string }; compared_with: string;
  notice: { text: string; mismatches: Array<{ label: string; detail: string }> } | null;
  counts: Array<{ key: string; label: string; value: number | null; last_week: number | null; unit: string; source: string; pulled_at: string }>;
  happened: string[]; decisions: Array<{ what: string; where: string }>;
  target: { label: string; target: number; paid: number; remaining: number; days_left: number; daily_required: number; assumed_rate: number } | null;
  sources: Array<{ source: string; pulled_at: string }>; upcoming: Array<{ due_on: string; what: string }>;
  approval: { id: string; status: string; decided_by: string | null } | null; delivery: string;
}
const BASE = '/api/admin/admissions-ops/reports/weekly-opportunity';
export async function getWeekly(): Promise<WeeklyPayload> { return (await api.get<WeeklyPayload>(BASE)).data; }
export async function sendWeeklyForApproval(): Promise<{ approval_id: string | null; created: boolean; outcome: string }> {
  return (await api.post<{ approval_id: string | null; created: boolean; outcome: string }>(`${BASE}/send-for-approval`)).data;
}
