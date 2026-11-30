import api from '../utils/api';

/** The TFC audit (AO6.4). Mirrors backend routes/admin/admissionsOpsTfcRoutes.ts. Its own module so screens and tests
 *  that mock admissionsOpsApi are not affected. Nothing here is sent to TFC. */
export interface TfcSnapshotMeta { id: string; file_name: string; as_of: string; row_count: number; uploaded_by: string; uploaded_at: string }
export type TfcChargeOff = { state: 'confirmed'; text: string; confirmed_on: string } | { state: 'not_confirmed'; text: 'Not confirmed'; file_says: string | null } | { state: 'not_applicable'; text: 'Not applicable' };
export interface TfcAccountRow {
  row: number; account_id: string | null; student: string; contract_status: string; initiated_by: string; reason: string; academic_status: string;
  payment_history: string; charge_off: TfcChargeOff; exceptions: Array<{ id: string; label: string }>;
}
export interface TfcAuditPayload {
  notice: string;
  history: TfcSnapshotMeta[];
  columns: { required: string; optional: string };
  snapshot: (TfcSnapshotMeta & { source: string }) | null;
  categories: Array<{ label: string; n: number; share: number }>;
  exceptions: Array<{ id: string; label: string; detail: string; n: number }>;
  accounts: TfcAccountRow[];
}
export interface TfcRowError { row: number | null; column: string | null; message: string }
export type TfcUploadResult = { ok: true; created: boolean; snapshot: TfcSnapshotMeta } | { ok: false; error: string; errors: TfcRowError[]; total_errors: number };

export async function getTfcAudit(): Promise<TfcAuditPayload> {
  return (await api.get<TfcAuditPayload>('/api/admin/admissions-ops/tfc-audit')).data;
}

/** A 400 with row errors is a result, not a failure: the screen lists the rows to fix. Any other error rejects. */
export async function uploadTfcExport(input: { file_name: string; as_of: string; csv: string }): Promise<TfcUploadResult> {
  try {
    return (await api.post<TfcUploadResult>('/api/admin/admissions-ops/tfc-audit/uploads', input)).data;
  } catch (err: unknown) {
    const r = (err as { response?: { status?: number; data?: { error?: string; errors?: TfcRowError[]; total_errors?: number } } }).response;
    if (r?.status === 400) return { ok: false, error: r.data?.error ?? 'The file was not stored.', errors: r.data?.errors ?? [], total_errors: r.data?.total_errors ?? 0 };
    throw err;
  }
}
