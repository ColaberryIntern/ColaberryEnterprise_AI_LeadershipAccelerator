import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildCompliance, buildDocuments, buildLetter } from '../../services/admissionsOps/compliance/complianceOverview';
import { mayOpenDocuments } from '../../services/admissionsOps/compliance/complianceRules';
import { DocumentInput, RequestInput, StaffInput, StatusInput, logRequest, namedStaff, recordDocument, saveNamedStaff, setRequestStatus } from '../../services/admissionsOps/compliance/complianceStore';
import { mayEditTargets } from '../../services/admissionsOps/today/targets';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Compliance (AO7.3), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on every route).
 *   GET  /compliance                       requests with deadlines (Central), invoiced enrollments, document COUNTS
 *   POST /compliance/requests              log an agency request (a person; the same request twice keeps one)
 *   POST /compliance/requests/:id/status   move a request along (a person)
 *   GET  /compliance/documents             the documents per student          NAMED STAFF ONLY (403 otherwise)
 *   POST /compliance/documents             record a document's state          NAMED STAFF ONLY
 *   GET  /compliance/letters/:ref          a verification letter from records NAMED STAFF ONLY; 422 when a field is missing
 *   GET  /compliance/staff, PUT /compliance/staff   the named-staff list (read: named staff or an editor; edit: owner or admin)
 * The agent is never named staff and never writes here.
 */
const Iso = z.string().datetime({ offset: true });
const Student = z.object({ enrollment_id: z.string(), name: z.string(), link: z.string() }).strict();
const Overview = z.object({
  generated_at: Iso, today: z.string(),
  tiles: z.object({ requests_open: z.number().int(), overdue: z.number().int(), due_within_4_days: z.number().int(), deadlines_next_14_days: z.array(z.string()), documents_missing: z.number().int(),
    documents_students: z.number().int(), invoices_unpaid: z.number().int(), oldest_unpaid_days: z.number().int() }).strict(),
  requests: z.array(z.object({ id: z.string(), agency: z.string(), subject: z.string(), student: Student.nullable(), asked: z.string(), received_on: z.string(), due_on: z.string(),
    days_left: z.number().int(), due: z.string(), status: z.string() }).strict()),
  invoices: z.object({ source: z.string(), rows: z.array(z.object({ enrollment_id: z.string(), name: z.string(), billed_to: z.string().nullable(), invoiced_on: z.string(), link: z.string(),
    age_days: z.number().int(), payment_found: z.boolean(), step: z.string() }).strict()) }).strict(),
  not_read: z.array(z.object({ what: z.string(), needs: z.string() }).strict()),
  documents_rule: z.string(),
}).strict();
const Documents = z.object({ documents: z.array(Student.extend({ id: z.string(), kind: z.string(), period: z.string().nullable(), state: z.string(), note: z.string().nullable(),
  updated_by: z.string(), updated_at: Iso }).strict()) }).strict();
const Letter = z.object({ ok: z.literal(true), text: z.string(), fields: z.array(z.string()), template: z.object({ doc_key: z.string(), version: z.number().int() }).strict().nullable() }).strict();
const Uuid = z.object({ id: z.string().uuid() });
const RefP = z.object({ ref: z.string().uuid() });

async function namedGate(req: Request, res: Response): Promise<boolean> {
  const c = callerOf(req);
  const ok = mayOpenDocuments({ actor: c.actor, email: req.admin?.email ?? null, mgmtRole: req.admin?.mgmt_role }, await namedStaff());
  if (!ok) res.status(403).json({ error: 'Compliance documents open only for named compliance staff.' });
  return ok;
}
const person = (req: Request, res: Response) => {
  const c = callerOf(req);
  if (c.actor === 'agent') { res.status(403).json({ error: 'Compliance records are entered by a person.' }); return null; }
  return c;
};

export async function getCompliance(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Overview, await buildCompliance(new Date()), 'admissions_ops_compliance'); }
  catch (err) { logFailure('admissions_ops_compliance_failed', err); res.status(500).json({ error: 'Compliance did not load.' }); }
}

export async function postRequest(req: Request, res: Response): Promise<void> {
  const c = person(req, res); if (!c) return;
  const b = RequestInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid request.' }); return; }
  try { res.status(200).json(await logRequest(b.data, c.onBehalfOf)); }
  catch (err) { logFailure('admissions_ops_compliance_request_failed', err); res.status(500).json({ error: 'The request was not saved.' }); }
}

export async function postStatus(req: Request, res: Response): Promise<void> {
  const c = person(req, res); if (!c) return;
  const p = Uuid.safeParse(req.params); const b = StatusInput.safeParse(req.body);
  if (!p.success || !b.success) { res.status(400).json({ error: 'Send a known status for a request id.' }); return; }
  try { (await setRequestStatus(p.data.id, b.data.status, c.onBehalfOf)) ? res.json({ ok: true }) : res.status(404).json({ error: 'No such request.' }); }
  catch (err) { logFailure('admissions_ops_compliance_status_failed', err); res.status(500).json({ error: 'The status was not saved.' }); }
}

export async function getDocuments(req: Request, res: Response): Promise<void> {
  try {
    if (!(await namedGate(req, res))) return;
    sendValidated(res, Documents, { documents: await buildDocuments() }, 'admissions_ops_compliance_documents');
  } catch (err) { logFailure('admissions_ops_compliance_documents_failed', err); res.status(500).json({ error: 'The documents did not load.' }); }
}

export async function postDocument(req: Request, res: Response): Promise<void> {
  try {
    if (!(await namedGate(req, res))) return;
    const b = DocumentInput.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Invalid document.' }); return; }
    res.json(await recordDocument(b.data, callerOf(req).onBehalfOf));
  } catch (err) { logFailure('admissions_ops_compliance_document_failed', err); res.status(500).json({ error: 'The document was not saved.' }); }
}

export async function getLetter(req: Request, res: Response): Promise<void> {
  const p = RefP.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed enrollment reference.' }); return; }
  try {
    if (!(await namedGate(req, res))) return;
    const l = await buildLetter(p.data.ref, new Date());
    if (!l) { res.status(404).json({ error: 'No such enrollment.' }); return; }
    if (!l.ok) {
      res.status(422).json(l.reason === 'no_template'
        ? { error: 'No approved verification-letter template in Knowledge. Add one (a template whose title names a verification letter).', reason: 'no_template' }
        : { error: `The letter was not built: no record for ${l.missing.join(', ')}. Nothing is blanked or typed in.`, reason: 'missing_fields', missing: l.missing });
      return;
    }
    sendValidated(res, Letter, l, 'admissions_ops_compliance_letter');
  } catch (err) { logFailure('admissions_ops_compliance_letter_failed', err); res.status(500).json({ error: 'The letter did not build.' }); }
}

/** Named staff read the list; an owner or admin who edits it may read it too, so a replace is never made blind. */
export async function getStaff(req: Request, res: Response): Promise<void> {
  try {
    if (!mayEditTargets(req.admin, callerOf(req).actor) && !(await namedGate(req, res))) return;
    res.json({ emails: await namedStaff(), may_edit: mayEditTargets(req.admin, callerOf(req).actor) });
  }
  catch (err) { logFailure('admissions_ops_compliance_staff_failed', err); res.status(500).json({ error: 'The list did not load.' }); }
}

export async function putStaff(req: Request, res: Response): Promise<void> {
  const c = callerOf(req);
  if (!mayEditTargets(req.admin, c.actor)) { res.status(403).json({ error: 'Only an owner or admin edits the named compliance staff.' }); return; }
  const b = StaffInput.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Send a list of staff emails.' }); return; }
  try { res.json({ emails: await saveNamedStaff(b.data.emails, req.admin?.sub) }); }
  catch (err) { logFailure('admissions_ops_compliance_staff_save_failed', err); res.status(500).json({ error: 'The list was not saved.' }); }
}

const router = Router();
const gate = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/compliance', gate, getCompliance);
router.post('/api/admin/admissions-ops/compliance/requests', gate, postRequest);
router.post('/api/admin/admissions-ops/compliance/requests/:id/status', gate, postStatus);
router.get('/api/admin/admissions-ops/compliance/documents', gate, getDocuments);
router.post('/api/admin/admissions-ops/compliance/documents', gate, postDocument);
router.get('/api/admin/admissions-ops/compliance/letters/:ref', gate, getLetter);
router.get('/api/admin/admissions-ops/compliance/staff', gate, getStaff);
router.put('/api/admin/admissions-ops/compliance/staff', gate, putStaff);

export default router;
