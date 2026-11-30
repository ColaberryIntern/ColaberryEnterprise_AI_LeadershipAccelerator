import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { centralDay } from '../../services/admissionsOps/alerts/alertEngine';
import { assembleAudit } from '../../services/admissionsOps/tfc/tfcAudit';
import { CorruptSnapshot, UploadInput, latestSnapshot, snapshotHistory, uploadSnapshot } from '../../services/admissionsOps/tfc/tfcStore';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * The TFC audit (AO6.4), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /tfc-audit          the latest snapshot as the audit (categories, computed exceptions, accounts with contract,
 *                            academic and money kept apart), the snapshot history, and the standing notice (always)
 *   POST /tfc-audit/uploads  upload a TFC export as CSV text: { file_name, as_of, csv }. A malformed file is 400 with the
 *                            row numbers; the same file twice keeps one snapshot (200, created false). A person only:
 *                            the agent never uploads (403). Nothing is sent to TFC.
 */
const Iso = z.string().datetime({ offset: true });
const Meta = z.object({ id: z.string(), file_name: z.string(), as_of: z.string(), row_count: z.number().int(), uploaded_by: z.string(), uploaded_at: Iso }).strict();
const ChargeOff = z.discriminatedUnion('state', [
  z.object({ state: z.literal('confirmed'), text: z.string(), confirmed_on: z.string() }).strict(),
  z.object({ state: z.literal('not_confirmed'), text: z.literal('Not confirmed'), file_says: z.string().nullable() }).strict(),
  z.object({ state: z.literal('not_applicable'), text: z.literal('Not applicable') }).strict(),
]);
const Account = z.object({ row: z.number().int(), account_id: z.string().nullable(), student: z.string(), contract_status: z.string(), initiated_by: z.string(), reason: z.string(),
  academic_status: z.string(), payment_history: z.string(), charge_off: ChargeOff, exceptions: z.array(z.object({ id: z.string(), label: z.string() }).strict()) }).strict();
const Audit = z.object({
  notice: z.string().min(1),
  history: z.array(Meta),
  columns: z.object({ required: z.string(), optional: z.string() }).strict(),
  snapshot: Meta.extend({ source: z.string() }).strict().nullable(),
  categories: z.array(z.object({ label: z.string(), n: z.number().int(), share: z.number() }).strict()),
  exceptions: z.array(z.object({ id: z.string(), label: z.string(), detail: z.string(), n: z.number().int() }).strict()),
  accounts: z.array(Account),
}).strict();

export async function getTfcAudit(_req: Request, res: Response): Promise<void> {
  try {
    const [latest, history] = await Promise.all([latestSnapshot(), snapshotHistory()]);
    sendValidated(res, Audit, assembleAudit(latest, history), 'admissions_ops_tfc_audit');
  } catch (err) {
    logFailure('admissions_ops_tfc_audit_failed', err);
    res.status(500).json({ error: err instanceof CorruptSnapshot ? 'The latest TFC snapshot is damaged; upload the export again.' : 'The TFC audit did not load.' });
  }
}

export async function postTfcUpload(req: Request, res: Response): Promise<void> {
  const caller = callerOf(req);
  if (caller.actor === 'agent') { res.status(403).json({ error: 'A TFC export is uploaded by a person.' }); return; }
  const b = UploadInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Send file_name, as_of and csv.' }); return; }
  if (b.data.as_of > centralDay(new Date())) { res.status(400).json({ error: 'The export date is in the future.' }); return; }
  try {
    const r = await uploadSnapshot(b.data, caller.onBehalfOf);
    if (!r.ok) { res.status(400).json({ error: 'The file was not stored: fix the rows below and upload it again.', errors: r.errors, total_errors: r.total_errors }); return; }
    sendValidated(res, z.object({ ok: z.literal(true), created: z.boolean(), snapshot: Meta }).strict(), r, 'admissions_ops_tfc_upload');
  } catch (err) { logFailure('admissions_ops_tfc_upload_failed', err); res.status(500).json({ error: 'The upload was not stored.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/tfc-audit', requireSection('admissions_ops'), getTfcAudit);
router.post('/api/admin/admissions-ops/tfc-audit/uploads', requireSection('admissions_ops'), postTfcUpload);

export default router;
