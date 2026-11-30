import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildPayments } from '../../services/admissionsOps/payments/paymentsOverview';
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

const router = Router();
router.get('/api/admin/admissions-ops/payments', requireSection('admissions_ops'), getPayments);

export default router;
