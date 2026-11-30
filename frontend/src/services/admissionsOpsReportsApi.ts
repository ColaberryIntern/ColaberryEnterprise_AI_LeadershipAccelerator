import api from '../utils/api';

/** Reports (AO8.1). Mirrors backend routes/admin/admissionsOpsReportsRoutes.ts. Its own module so screens and tests
 *  that mock admissionsOpsApi are not affected. Building a run is a person's action. */
export type Cadence = 'daily' | 'weekly' | 'monthly';
export interface ReportFigure { key: string; label: string; value: number | null; unit: 'count' | 'usd' | 'percent'; kind: 'period' | 'now'; source: string; pulled_at: string; note: string | null }
export interface ReportRun { id: string; report: string; period_key: string; period_start: string; period_end: string; status: string; figures: ReportFigure[]; built_by: string; built_at: string; approved_by: string | null; approved_at: string | null }
export interface ReportListItem { id: string; title: string; cadences: Cadence[]; needs: { system: string; what: string } | null; latest: { period_key: string; status: string; built_at: string; approved_by: string | null } | null }
export interface RunDetail {
  report: { id: string; title: string; needs: { system: string; what: string } | null }; run: ReportRun; previous: { key: string; label: string };
  comparison: Array<{ key: string; label: string; unit: string; current: number | null; previous: number | null; change: number | null; basis: string }>;
}

const BASE = '/api/admin/admissions-ops/reports';
export async function getReports(): Promise<ReportListItem[]> { return (await api.get<{ reports: ReportListItem[] }>(BASE)).data.reports; }
export async function buildReport(id: string, cadence: Cadence): Promise<{ run: ReportRun; created: boolean; frozen: boolean }> {
  return (await api.post<{ run: ReportRun; created: boolean; frozen: boolean }>(`${BASE}/${id}/runs`, { cadence })).data;
}
export async function getRun(id: string, periodKey: string): Promise<RunDetail> { return (await api.get<RunDetail>(`${BASE}/${id}/runs/${periodKey}`)).data; }
