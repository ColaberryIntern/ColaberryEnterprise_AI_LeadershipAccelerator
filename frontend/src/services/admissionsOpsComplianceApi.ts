import api from '../utils/api';

/** Compliance (AO7.3). Mirrors backend routes/admin/admissionsOpsComplianceRoutes.ts. Its own module so screens and
 *  tests that mock admissionsOpsApi are not affected. Documents and letters answer 403 unless the caller is named staff;
 *  a letter missing a record answers 422 with the fields, and both are results the screen shows, not failures. */
export interface ComplianceStudent { enrollment_id: string; name: string; link: string }
export interface CompliancePayload {
  generated_at: string; today: string;
  tiles: { requests_open: number; overdue: number; due_within_4_days: number; deadlines_next_14_days: string[]; documents_missing: number; documents_students: number; invoices_unpaid: number; oldest_unpaid_days: number };
  requests: Array<{ id: string; agency: string; subject: string; student: ComplianceStudent | null; asked: string; received_on: string; due_on: string; days_left: number; due: string; status: string }>;
  invoices: { source: string; rows: Array<{ enrollment_id: string; name: string; billed_to: string | null; invoiced_on: string; link: string; age_days: number; payment_found: boolean; step: string }> };
  not_read: Array<{ what: string; needs: string }>;
  documents_rule: string;
}
export interface ComplianceDocument extends ComplianceStudent { id: string; kind: string; period: string | null; state: string; note: string | null; updated_by: string; updated_at: string }
export type Gated<T> = { ok: true; data: T } | { ok: false; status: number; error: string; missing?: string[] };

const BASE = '/api/admin/admissions-ops/compliance';
async function gated<T>(p: Promise<{ data: T }>): Promise<Gated<T>> {
  try { return { ok: true, data: (await p).data }; } catch (err: unknown) {
    const r = (err as { response?: { status?: number; data?: { error?: string; missing?: string[] } } }).response;
    if (r?.status === 403 || r?.status === 422 || r?.status === 404) return { ok: false, status: r.status, error: r.data?.error ?? 'Not available.', missing: r.data?.missing };
    throw err;
  }
}

export async function getCompliance(): Promise<CompliancePayload> { return (await api.get<CompliancePayload>(BASE)).data; }
export const getDocuments = () => gated(api.get<{ documents: ComplianceDocument[] }>(`${BASE}/documents`));
export const getLetter = (enrollmentId: string) => gated(api.get<{ ok: true; text: string; fields: string[]; template: { doc_key: string; version: number } | null }>(`${BASE}/letters/${encodeURIComponent(enrollmentId)}`));
export const getStaff = () => gated(api.get<{ emails: string[]; may_edit: boolean }>(`${BASE}/staff`));
export async function saveStaff(emails: string[]): Promise<{ emails: string[] }> { return (await api.put<{ emails: string[] }>(`${BASE}/staff`, { emails })).data; }
export async function recordDocument(input: { enrollment_id: string; kind: string; period: string | null; state: string; note: string | null }): Promise<{ id: string; created: boolean }> {
  return (await api.post<{ id: string; created: boolean }>(`${BASE}/documents`, input)).data;
}
export async function logRequest(input: { agency: string; enrollment_id: string | null; subject_label: string; asked: string; received_on: string; due_on: string }): Promise<{ id: string; created: boolean }> {
  return (await api.post<{ id: string; created: boolean }>(`${BASE}/requests`, input)).data;
}
