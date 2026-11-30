import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildWeekly, sendForApproval } from '../../services/admissionsOps/reports/weeklyReport';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * The Weekly Opportunity Report (AO8.2), under /api/admin/admissions-ops (requireSection on each route).
 *   GET  /reports/weekly-opportunity                     this week's report, with the check-before-sending notice when
 *                                                        a reconciliation mismatch touches it
 *   POST /reports/weekly-opportunity/send-for-approval   one level-5 Approvals item per week carrying the report text;
 *                                                        a second send returns the first. Delivery is in-app (M0 Q12).
 */
const Iso = z.string().datetime({ offset: true });
const Payload = z.object({
  week: z.object({ key: z.string(), label: z.string(), start: z.string(), end: z.string() }).strict(), compared_with: z.string(),
  notice: z.object({ text: z.string().min(1), mismatches: z.array(z.object({ label: z.string(), detail: z.string() }).strict()).min(1) }).strict().nullable(),
  counts: z.array(z.object({ key: z.string(), label: z.string(), value: z.number().nullable(), last_week: z.number().nullable(), unit: z.string(), source: z.string().min(1), pulled_at: Iso }).strict()),
  happened: z.array(z.string()), decisions: z.array(z.object({ what: z.string(), where: z.string() }).strict()),
  target: z.object({ label: z.string(), target: z.number().int(), paid: z.number().int(), remaining: z.number().int(), days_left: z.number().int(), daily_required: z.number().int(), assumed_rate: z.number() }).strict().nullable(),
  sources: z.array(z.object({ source: z.string(), pulled_at: Iso }).strict()),
  upcoming: z.array(z.object({ due_on: z.string(), what: z.string() }).strict()),
  approval: z.object({ id: z.string(), status: z.string(), decided_by: z.string().nullable() }).strict().nullable(),
  delivery: z.string(),
}).strict();

export async function getWeekly(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Payload, await buildWeekly(new Date()), 'admissions_ops_weekly_report'); }
  catch (err) { logFailure('admissions_ops_weekly_report_failed', err); res.status(500).json({ error: 'The weekly report did not load.' }); }
}

export async function postSend(req: Request, res: Response): Promise<void> {
  try {
    const r = await sendForApproval(callerOf(req), new Date());
    sendValidated(res, z.object({ approval_id: z.string().nullable(), created: z.boolean(), outcome: z.string() }).strict(), r, 'admissions_ops_weekly_report_send');
  } catch (err) { logFailure('admissions_ops_weekly_report_send_failed', err); res.status(500).json({ error: 'The report was not sent for approval.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/reports/weekly-opportunity', requireSection('admissions_ops'), getWeekly);
router.post('/api/admin/admissions-ops/reports/weekly-opportunity/send-for-approval', requireSection('admissions_ops'), postSend);

export default router;
