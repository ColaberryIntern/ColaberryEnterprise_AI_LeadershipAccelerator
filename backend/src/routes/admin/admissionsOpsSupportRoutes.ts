import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildSupport, checkOne } from '../../services/admissionsOps/support/supportOverview';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Support screen (AO7.1), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET /support                  open tickets about a student with the paid-without-access check on each, Zendesk's
 *                                 open tickets when connected (else not connected / down, with why), every student paid without access (90 days), the
 *                                 procedure and the existing-ticket rule. Read only.
 *   GET /support/check/:ref       the three-step check for one enrollment (404 when no such enrollment)
 */
const Iso = z.string().datetime({ offset: true });
const Step = z.object({ step: z.enum(['payment', 'enrollment', 'activation']), label: z.string(), source: z.enum(['paysimple', 'app_colaberry']),
  state: z.enum(['passed', 'failed', 'could_not_check', 'not_reached']), detail: z.string() }).strict();
const Check = z.object({ enrollment_id: z.string(), steps: z.array(Step).length(3), first_failed: z.enum(['payment', 'enrollment', 'activation']).nullable(),
  result: z.enum(['all_passed', 'failed', 'could_not_check']), resolution: z.string() }).strict();
const Student = z.object({ enrollment_id: z.string(), name: z.string(), link: z.string() }).strict();
const Payload = z.object({
  generated_at: Iso,
  zendesk: z.object({ state: z.enum(['connected', 'not_connected', 'down']), needs: z.string(), pulled_at: Iso.nullable(), unread: z.string().nullable(),
    total: z.number().int().nonnegative().nullable(),
    tickets: z.array(z.object({ id: z.number().int().positive(), subject: z.string(), status: z.string(), updated_at: Iso, requester: z.string(), url: z.string().url(),
      student: z.object({ enrollment_id: z.string(), link: z.string() }).strict().nullable() }).strict()) }).strict(),
  tickets: z.array(z.object({ id: z.string(), number: z.number().int(), title: z.string(), type: z.string(), status: z.string(), priority: z.string(),
    open_days: z.number().int().nonnegative(), assigned: z.string(), student: Student.nullable(), check: Check.nullable() }).strict()),
  by_type: z.array(z.object({ type: z.string(), n: z.number().int(), share: z.number() }).strict()),
  paid_without_access: z.object({ count: z.number().int(), window_days: z.number().int(),
    students: z.array(Student.extend({ open_tickets: z.number().int(), check: Check }).strict()) }).strict(),
  procedure: z.array(z.object({ step: z.string(), does: z.string() }).strict()).length(4),
  rule: z.string().min(1),
}).strict();
const RefParams = z.object({ ref: z.string().uuid() });

export async function getSupport(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Payload, await buildSupport(new Date()), 'admissions_ops_support'); }
  catch (err) { logFailure('admissions_ops_support_failed', err); res.status(500).json({ error: 'Support did not load.' }); }
}

export async function getCheck(req: Request, res: Response): Promise<void> {
  const p = RefParams.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed enrollment reference.' }); return; }
  try {
    const c = await checkOne(p.data.ref);
    if (!c) { res.status(404).json({ error: 'No such enrollment.' }); return; }
    sendValidated(res, Check, c, 'admissions_ops_support_check');
  } catch (err) { logFailure('admissions_ops_support_check_failed', err); res.status(500).json({ error: 'The check did not finish.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/support', requireSection('admissions_ops'), getSupport);
router.get('/api/admin/admissions-ops/support/check/:ref', requireSection('admissions_ops'), getCheck);

export default router;
