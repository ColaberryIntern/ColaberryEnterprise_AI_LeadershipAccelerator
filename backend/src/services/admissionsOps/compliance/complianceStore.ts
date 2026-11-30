/**
 * Compliance storage (AO7.3). Agency requests and document states are entered by staff (no agency mailbox is read).
 * Idempotent: logging the same request (agency, student, what was asked, received date) twice keeps one row; recording
 * a document state again updates the one row for that student, kind and period. The named-staff list is a setting.
 */
import { createHash } from 'crypto';
import { UniqueConstraintError } from 'sequelize';
import { z } from 'zod';
import AdmissionsOpsAgencyRequest from '../../../models/AdmissionsOpsAgencyRequest';
import AdmissionsOpsComplianceDocument from '../../../models/AdmissionsOpsComplianceDocument';
import { getSetting, setSetting } from '../../settingsService';

export const STAFF_SETTING = 'admissions_ops_compliance_staff';
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'Not a real date.');
export const REQUEST_STATUSES = ['open', 'waiting_on_student', 'letter_drafted', 'sent', 'closed'] as const;
export const RequestInput = z.object({
  agency: z.string().trim().min(1).max(120),
  enrollment_id: z.string().uuid().nullable().default(null),
  subject_label: z.string().trim().min(1).max(200),
  asked: z.string().trim().min(1).max(2_000),
  received_on: IsoDate,
  due_on: IsoDate,
}).strict().refine((r) => r.due_on >= r.received_on, { message: 'The due date is before the date it was received.', path: ['due_on'] });
export type RequestInput = z.infer<typeof RequestInput>;
export const StatusInput = z.object({ status: z.enum(REQUEST_STATUSES) }).strict();
export const DOC_KINDS = ['signed_enrollment_form', 'eligibility_letter', 'attendance_signoff', 'training_plan', 'other'] as const;
export const DocumentInput = z.object({
  enrollment_id: z.string().uuid(),
  kind: z.enum(DOC_KINDS),
  period: z.string().regex(/^\d{4}-\d{2}$/).nullable().default(null),
  state: z.enum(['missing', 'requested', 'received']),
  note: z.string().trim().max(1_000).nullable().default(null),
}).strict();
export type DocumentInput = z.infer<typeof DocumentInput>;
export const StaffInput = z.object({ emails: z.array(z.string().trim().toLowerCase().email()).max(50) }).strict();

/** findOrCreate, but a concurrent identical insert that loses on the unique index re-reads the winner instead of failing. */
async function once<T>(create: () => Promise<[T, boolean]>, reread: () => Promise<T | null>): Promise<[T, boolean]> {
  try { return await create(); } catch (err) {
    if (!(err instanceof UniqueConstraintError)) throw err;
    const row = await reread();
    if (!row) throw err;
    return [row, false];
  }
}

const key = (...parts: Array<string | null>) => createHash('sha256').update(parts.map((p) => (p ?? '').trim().toLowerCase()).join('\n')).digest('hex');

export async function logRequest(input: RequestInput, by: string): Promise<{ id: string; created: boolean }> {
  const request_key = key(input.agency, input.enrollment_id, input.asked, input.received_on);
  const [row, created] = await once(() => AdmissionsOpsAgencyRequest.findOrCreate({ where: { request_key }, defaults: { request_key, ...input, status: 'open', created_by: by, updated_by: by } }),
    () => AdmissionsOpsAgencyRequest.findOne({ where: { request_key } }));
  return { id: row.id, created };
}

export async function setRequestStatus(id: string, status: typeof REQUEST_STATUSES[number], by: string): Promise<boolean> {
  const [n] = await AdmissionsOpsAgencyRequest.update({ status, updated_by: by, updated_at: new Date() }, { where: { id } });
  return n > 0;
}

export async function listRequests() {
  return AdmissionsOpsAgencyRequest.findAll({ where: { status: ['open', 'waiting_on_student', 'letter_drafted'] }, order: [['due_on', 'ASC'], ['created_at', 'ASC']], limit: 200 });
}

export async function recordDocument(input: DocumentInput, by: string): Promise<{ id: string; created: boolean }> {
  const doc_key = key(input.enrollment_id, input.kind, input.period);
  const [row, created] = await once(() => AdmissionsOpsComplianceDocument.findOrCreate({ where: { doc_key }, defaults: { doc_key, ...input, updated_by: by } }),
    () => AdmissionsOpsComplianceDocument.findOne({ where: { doc_key } }));
  if (!created) await row.update({ state: input.state, note: input.note, updated_by: by, updated_at: new Date() });
  return { id: row.id, created };
}

export async function listDocuments(onlyOpen: boolean) {
  return AdmissionsOpsComplianceDocument.findAll({ where: onlyOpen ? { state: ['missing', 'requested'] } : {}, order: [['updated_at', 'DESC']], limit: 500 });
}

export async function namedStaff(): Promise<string[]> {
  const v: unknown = await getSetting(STAFF_SETTING);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
/** adminId: the editor's admin user id (system_settings.updated_by is a UUID); anything else is recorded as no editor. */
export async function saveNamedStaff(emails: string[], adminId: string | undefined): Promise<string[]> {
  const clean = [...new Set(emails.map((e) => e.trim().toLowerCase()))].sort();
  await setSetting(STAFF_SETTING, clean, adminId && z.string().uuid().safeParse(adminId).success ? adminId : undefined);
  return clean;
}
