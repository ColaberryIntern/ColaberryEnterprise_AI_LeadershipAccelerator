/**
 * TFC snapshot storage (AO6.4). An upload is validated first (tfcCsv) and only then stored; a file that fails validation
 * stores nothing. The same file twice (same content hash) keeps the first snapshot and reports it was already there.
 * findOrCreate on the UNIQUE content_hash: a concurrent second upload loses on the index and is re-read, never doubled.
 * Stored rows are validated again on read, so a hand-edited or corrupted row is reported, never shown.
 */
import { z } from 'zod';
import AdmissionsOpsTfcSnapshot from '../../../models/AdmissionsOpsTfcSnapshot';
import { ACADEMIC_STATUSES, CONTRACT_STATUSES, PARTIES, parseTfcCsv, type CsvError, type TfcAccount } from './tfcCsv';
import type { SnapshotMeta } from './tfcAudit';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date.');
export const UploadInput = z.object({
  file_name: z.string().trim().min(1).max(200),
  as_of: IsoDate,
  csv: z.string().min(1).max(1_000_000),
}).strict();
export type UploadInput = z.infer<typeof UploadInput>;

const StoredAccount = z.object({
  row: z.number().int(), account_id: z.string().nullable(), student: z.string(), email: z.string().nullable(), contract_status: z.enum(CONTRACT_STATUSES),
  initiated_by: z.enum(PARTIES), reason: z.string(), academic_status: z.enum(ACADEMIC_STATUSES), payment_history: z.string(), withdrawal_request: z.boolean(),
  previously_extended: z.boolean(), charge_off: z.string().nullable(), tfc_confirmed_on: z.string().nullable(),
}).strict();

export class CorruptSnapshot extends Error { readonly error_class = 'ContractViolation'; }

const meta = (r: AdmissionsOpsTfcSnapshot): SnapshotMeta => ({ id: r.id, file_name: r.file_name, as_of: r.as_of, row_count: r.row_count, uploaded_by: r.uploaded_by, uploaded_at: new Date(r.created_at).toISOString() });

export type UploadResult = { ok: true; created: boolean; snapshot: SnapshotMeta } | { ok: false; errors: CsvError[]; total_errors: number };

export async function uploadSnapshot(input: UploadInput, by: string): Promise<UploadResult> {
  const parsed = parseTfcCsv(input.csv);
  if (!parsed.ok) return parsed;
  const [row, created] = await AdmissionsOpsTfcSnapshot.findOrCreate({
    where: { content_hash: parsed.content_hash },
    defaults: { content_hash: parsed.content_hash, file_name: input.file_name, as_of: input.as_of, row_count: parsed.accounts.length, rows: parsed.accounts, uploaded_by: by },
  });
  return { ok: true, created, snapshot: meta(row) };
}

export async function latestSnapshot(): Promise<{ meta: SnapshotMeta; accounts: TfcAccount[] } | null> {
  const row = await AdmissionsOpsTfcSnapshot.findOne({ order: [['as_of', 'DESC'], ['created_at', 'DESC']] });
  if (!row) return null;
  const accounts = z.array(StoredAccount).safeParse(row.rows);
  if (!accounts.success) throw new CorruptSnapshot(`Snapshot ${row.id} does not match the TFC row contract.`);
  return { meta: meta(row), accounts: accounts.data };
}

export async function snapshotHistory(): Promise<SnapshotMeta[]> {
  return (await AdmissionsOpsTfcSnapshot.findAll({ attributes: ['id', 'file_name', 'as_of', 'row_count', 'uploaded_by', 'created_at'], order: [['as_of', 'DESC'], ['created_at', 'DESC']], limit: 20 })).map(meta);
}
