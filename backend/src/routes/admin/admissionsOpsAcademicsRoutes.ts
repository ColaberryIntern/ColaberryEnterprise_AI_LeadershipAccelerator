import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildAcademics } from '../../services/admissionsOps/academics/academicsOverview';
import { SystemId } from '../../services/admissionsOps/todaySchema';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Academics screen (AO6.2), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on the route).
 *   GET /academics   cohorts with completion, attendance (once sessions are held), not started and at risk; students who
 *                    need a nudge with one suggested step; the paid status mix; membership anniversaries from each
 *                    conversion date; curriculum completion; and what is not read. Read only.
 */
const Iso = z.string().datetime({ offset: true });
const Pct = z.number().int().min(0).max(100).nullable();
const Payload = z.object({
  generated_at: Iso, source: SystemId, pulled_at: Iso,
  cohorts: z.array(z.object({ id: z.string(), name: z.string(), program: z.string().nullable(), start_date: z.string(), first_session: z.string(), last_session: z.string(),
    students: z.number().int().nonnegative(), sessions_held: z.boolean(), average_completion: Pct, attendance: Pct, not_started: z.number().int().nonnegative().nullable(), at_risk: z.number().int().nonnegative() })),
  nudges: z.array(z.object({ enrollment_id: z.string(), name: z.string(), cohort: z.string(), changed: z.string(), step: z.string(), last_activity: Iso.nullable(), link: z.string() })),
  status_mix: z.array(z.object({ status: z.string(), n: z.number().int().nonnegative(), share: z.number() })),
  membership: z.object({ members: z.number().int().nonnegative(), anniversaries_this_month: z.number().int().nonnegative(),
    next_30_days: z.array(z.object({ enrollment_id: z.string(), name: z.string(), plan: z.enum(['annual', 'monthly']), converted_on: z.string(), anniversary: z.string() })), note: z.string() }),
  completion: z.object({ finished_all_cards: z.number().int().nonnegative(), certificates_issued: z.null() }),
  not_read: z.array(z.object({ what: z.string(), why: z.string() })),
});

export async function getAcademics(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Payload, await buildAcademics(new Date()), 'admissions_ops_academics'); }
  catch (err) { logFailure('admissions_ops_academics_failed', err); res.status(500).json({ error: 'Academics did not load.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/academics', requireSection('admissions_ops'), getAcademics);

export default router;
