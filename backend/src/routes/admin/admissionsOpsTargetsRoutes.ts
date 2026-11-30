import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { centralDay } from '../../services/admissionsOps/alerts/alertEngine';
import { currentTarget, listTargets, mayEditTargets, saveTarget, targetInput } from '../../services/admissionsOps/today/targets';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Enrollment targets (AO5.2), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   GET  /targets   the current target (null when none covers today), the last 20 edits, and whether the caller may set one
 *   POST /targets   leadership sets a target: a new row with who and when (append-only). 403 for anyone else and for
 *                   the agent; 400 with the first problem for invalid input.
 */
const Row = z.object({ id: z.string(), label: z.string(), target: z.number().int(), starts_on: z.string(), ends_on: z.string(), assumed_rate: z.number(),
  set_by: z.string(), set_at: z.string(), note: z.string().nullable() });
const ListOut = z.object({ current: Row.nullable(), history: z.array(Row), may_edit: z.boolean() });

export async function getTargets(req: Request, res: Response): Promise<void> {
  try {
    const today = centralDay(new Date());
    const [current, history] = await Promise.all([currentTarget(today), listTargets()]);
    sendValidated(res, ListOut, { current, history, may_edit: mayEditTargets(req.admin, callerOf(req).actor) }, 'admissions_ops_targets');
  } catch (err) { logFailure('admissions_ops_targets_failed', err); res.status(500).json({ error: 'Targets did not load.' }); }
}

export async function postTarget(req: Request, res: Response): Promise<void> {
  const caller = callerOf(req);
  if (!mayEditTargets(req.admin, caller.actor)) { res.status(403).json({ error: 'Only leadership sets the enrollment target.' }); return; }
  const parsed = targetInput(centralDay(new Date())).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid target.' }); return; }
  try { sendValidated(res, Row, await saveTarget(parsed.data, caller.onBehalfOf), 'admissions_ops_target_save'); }
  catch (err) { logFailure('admissions_ops_target_save_failed', err); res.status(500).json({ error: 'The target was not saved.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/targets', requireSection('admissions_ops'), getTargets);
router.post('/api/admin/admissions-ops/targets', requireSection('admissions_ops'), postTarget);

export default router;
