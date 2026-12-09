import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildPayments } from '../../services/admissionsOps/payments/paymentsOverview';
import { applyInvoicePayment } from '../../services/billing/invoicePaymentApply';
import { callerOf } from './admissionsOpsAgentRoutes';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Payments screen (AO6.3), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on the route).
 *   GET /payments   the reconciliation checks (both sides and their sources for each), failed recurring payments with one
 *                   suggested step, the plan mix, and what waits on approval. Read only: no write to any payment system.
 *                   No card or bank detail is in the contract (strict objects: an extra field is a contract violation).
 */
const Iso = z.string().datetime({ offset: true });
const Side = z.object({ system: z.string(), label: z.string(), value: z.number().int().nullable(), state: z.enum(['ok', 'down', 'not_read']), note: z.string().nullable() }).strict();
const Payload = z.object({
  generated_at: Iso,
  checks: z.array(z.object({ id: z.string(), label: z.string(), left: Side, right: Side, result: z.enum(['matches', 'mismatch', 'needs', 'could_not_check']), detail: z.string(),
    exceptions: z.array(z.object({ label: z.string(), ref: z.string().nullable() }).strict()), pulled_at: Iso }).strict()),
  failures: z.array(z.object({ enrollment_id: z.string(), name: z.string(), plan: z.string(), what_happened: z.string(), last_attempt: Iso, step: z.string(), link: z.string() }).strict()),
  plan_mix: z.object({ total: z.number().int(), source: z.string(), pulled_at: Iso, plans: z.array(z.object({ plan: z.string(), label: z.string(), n: z.number().int(), share: z.number() }).strict()) }).strict(),
  waiting_on_approval: z.array(z.object({ id: z.string(), kind: z.string(), summary: z.string(), level: z.number().int(), created_at: Iso }).strict()),
  rule: z.string(),
}).strict();

export async function getPayments(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Payload, await buildPayments(new Date()), 'admissions_ops_payments'); }
  catch (err) { logFailure('admissions_ops_payments_failed', err); res.status(500).json({ error: 'Payments did not load.' }); }
}

/**
 *   POST /students/:ref/invoice-payment   apply ONE PaySimple payment, named by its id, to ONE student's membership.
 *                   { payment_id, plan, confirm }. confirm=false previews and writes nothing; confirm=true activates
 *                   through the same path checkout uses. Attribution is by payment id only, never email or amount.
 *                   See services/billing/invoicePaymentRules.ts. Writes to OUR records only, never to PaySimple.
 */
const ApplyParams = z.object({ ref: z.string().uuid() }).strict();
const ApplyBody = z.object({
  payment_id: z.string().regex(/^[1-9][0-9]{0,14}$/, 'A PaySimple payment ID is a number.'),
  plan: z.enum(['annual', 'monthly']),
  confirm: z.boolean(),
}).strict();
const ApplyResult = z.object({
  outcome: z.enum(['preview', 'applied', 'already_applied', 'refused', 'gateway_unavailable']),
  reason: z.string().nullable(),
  message: z.string(),
  payment: z.object({ id: z.string(), amount_cents: z.number().int(), status: z.string(), paid_at: Iso.nullable() }).strict().nullable(),
  price_cents: z.number().int().nullable(),
  credit_cents: z.number().int().nullable(),
  member_until: Iso.nullable(),
}).strict();

export async function postInvoicePayment(req: Request, res: Response): Promise<void> {
  // Money is applied by a person. The Admissions agent may suggest it, never do it.
  if (callerOf(req).actor === 'agent') { res.status(403).json({ error: 'A payment is applied by a person.' }); return; }
  const params = ApplyParams.safeParse(req.params);
  const body = ApplyBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: body.success ? 'That is not a student reference.' : body.error.issues[0]?.message ?? 'Bad request.' });
    return;
  }
  try {
    const result = await applyInvoicePayment({
      enrollmentId: params.data.ref, paymentId: body.data.payment_id, plan: body.data.plan, confirm: body.data.confirm,
      actorEmail: callerOf(req).onBehalfOf,
    });
    sendValidated(res, ApplyResult, result, 'admissions_ops_invoice_payment');
  } catch (err) {
    logFailure('admissions_ops_invoice_payment_failed', err);
    res.status(500).json({ error: 'That did not finish. Check the student before trying again.' });
  }
}

const router = Router();
router.get('/api/admin/admissions-ops/payments', requireSection('admissions_ops'), getPayments);
router.post('/api/admin/admissions-ops/students/:ref/invoice-payment', requireSection('admissions_ops'), postInvoicePayment);

export default router;
