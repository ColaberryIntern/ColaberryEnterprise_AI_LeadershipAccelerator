import { Router } from 'express';
import { z } from 'zod';
import { fail } from './boardRouteKit';
import { requireGovProject } from './boardGovRoutes';
import { sendValidated } from '../campusRoutes';
import { APPROVAL_STEPS, isApprovalStep } from '../../services/factory/govApprovals';
import { approveStep, getChain, liveApprovalDeps, type SubmittedPdfs } from '../../services/factory/govApprovalsService';

/**
 * The approval chain for one gov contract (GV2.3, Gov Contracts process Release 2). Behind the board sign-in (boardRoutes
 * mounts requireBoard on /api/board) AND requireGovProject (a member of the contract, an approver or the gov team; anyone else
 * is a 404 before anything is read). Who may approve each step is govApprovals.ts: Ali (GOV_DECIDERS) for the client email,
 * the gold gate and submitted; a gov_proposals holder (Sharath) for the facts review. Kes is left out.
 *
 *   GET  /api/board/gov/contracts/:projectId/approvals          200 { projectId, title, steps[4] }   404 not on file
 *   POST /api/board/gov/contracts/:projectId/approvals/:step    step = client_email | facts_review | gold_gate | submitted
 *        201 { already: false, record, basecamp, steps }   recorded now (who and when), Basecamp told once
 *        200 { already: true, record, ... }                approved before: the SAME record, nothing written or posted again
 *        403 NotYourApproval   409 OutOfOrder (an earlier step is missing) | GoldNotPassed (the package gold gate did not pass)
 *        body (submitted only, optional): { receipt: {name?, base64}, packageSummary: {name?, base64} } PDFs for the Basecamp close
 *   400 bad id, step or body   500 logged with its error class
 *
 * Nothing is ever sent to a client or a portal: the only side effect besides the record is the contract ticket's Basecamp comment.
 */
const router = Router();
const MAX_PDF_B64 = 2_400_000; // ~1.8 MB per PDF; the JSON body limit is 5 MB
const Pdf = z.object({ name: z.string().trim().min(1).max(200).optional(), base64: z.string().min(8).max(MAX_PDF_B64) }).strict();
const ApproveIn = z.object({ receipt: Pdf.optional(), packageSummary: Pdf.optional() }).strict()
  .refine((b) => !b.receipt === !b.packageSummary, { message: 'Give both the receipt and the package summary, or neither.' });

const StepOut = z.object({
  step: z.enum(APPROVAL_STEPS), number: z.number(), label: z.string(), who: z.string(), state: z.enum(['done', 'turn', 'waiting']),
  approvedBy: z.string().nullable(), approverName: z.string().nullable(), approvedAt: z.string().nullable(), approvedAtCt: z.string().nullable(),
  canApprove: z.boolean(),
}).strict();
const ChainOut = z.object({ projectId: z.string(), title: z.string(), steps: z.array(StepOut).length(4) }).strict();
const RecordOut = z.object({ id: z.string(), projectId: z.string(), step: z.enum(APPROVAL_STEPS), approvedBy: z.string(), approverName: z.string(),
  approvedAt: z.string(), approvedAtCt: z.string() }).strict();
const ApproveOut = z.object({ already: z.boolean(), record: RecordOut, basecamp: z.enum(['emitted', 'repeat', 'waiting_for_pdfs']),
  steps: z.array(StepOut).length(4) }).strict();

/** A PDF from the body: base64 that decodes to something starting %PDF, or null. */
function pdfOf(p: { name?: string; base64: string }): { name?: string; bytes: Buffer } | null {
  const bytes = Buffer.from(p.base64, 'base64');
  return bytes.length > 4 && bytes.subarray(0, 4).toString('latin1') === '%PDF' ? { ...(p.name ? { name: p.name } : {}), bytes } : null;
}

router.get('/api/board/gov/contracts/:projectId/approvals', requireGovProject, async (req, res) => {
  try {
    const out = await getChain(String(req.params.projectId), { email: req.board!.email }, liveApprovalDeps());
    if (out.status !== 200) { res.status(out.status).json(out.body); return; }
    sendValidated(res, ChainOut, out.body as z.infer<typeof ChainOut>, 'board_gov_approvals');
  } catch (err) { fail(res, err, 'board_gov_approvals_failed'); }
});

router.post('/api/board/gov/contracts/:projectId/approvals/:step', requireGovProject, async (req, res) => {
  const step = req.params.step;
  if (!isApprovalStep(step)) { res.status(400).json({ error: `The step is one of ${APPROVAL_STEPS.join(', ')}.`, error_class: 'ValidationError' }); return; }
  const body = ApproveIn.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: body.error.issues[0]?.message ?? 'Bad body.', error_class: 'ValidationError' }); return; }
  let pdfs: SubmittedPdfs | null = null;
  if (body.data.receipt && body.data.packageSummary) {
    if (step !== 'submitted') { res.status(400).json({ error: 'PDFs go only with "submitted".', error_class: 'ValidationError' }); return; }
    const receipt = pdfOf(body.data.receipt), packageSummary = pdfOf(body.data.packageSummary);
    if (!receipt || !packageSummary) { res.status(400).json({ error: 'The receipt and the package summary must be PDF files.', error_class: 'ValidationError' }); return; }
    pdfs = { receipt, packageSummary };
  }
  try {
    const who = req.board!;
    const out = await approveStep(String(req.params.projectId), step,
      { email: who.email, name: who.name, isMasterAdmin: who.sections.includes('program') }, pdfs, liveApprovalDeps());
    if (out.status !== 200 && out.status !== 201) { res.status(out.status).json(out.body); return; }
    res.status(out.status);
    sendValidated(res, ApproveOut, out.body as z.infer<typeof ApproveOut>, 'board_gov_approve');
  } catch (err) { fail(res, err, 'board_gov_approve_failed'); }
});

export default router;
