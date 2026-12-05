import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSchoolStudent } from './boardSchoolGuard';
import { fail } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';
import { batchGrid, GRID_STATES, SETUP_CHECKS, sqlSetupStore, type SetupStore } from '../../services/board/schoolSetup';

/**
 * SYNAPSE School setup status + the staff batch grid (SE1.7, CC-20261205-sch1). Mounted after requireBoard.
 *
 *   POST /api/board/school/setup        student: the six day-one checks, exactly once each. Upserted per enrollment, so
 *                                       the same post twice leaves the same row. 400 for anything else.
 *   GET  /api/board/school/grid?cohortId=   staff (or a board approver) only: each student of the batch in exactly one
 *                                       state (schoolSetup.classify). A student gets 403 (stays signed in: SYNAPSE signs
 *                                       out only on 401).
 *
 * Failure: a store error is logged and answered 500 with one sentence (boardRouteKit.fail).
 */
const Check = z.object({ id: z.enum(SETUP_CHECKS), ok: z.boolean(), detail: z.string().max(200).optional() }).strict();
export const SetupBody = z.object({
  checks: z.array(Check).length(SETUP_CHECKS.length).refine((cs) => new Set(cs.map((c) => c.id)).size === SETUP_CHECKS.length, 'each check exactly once'),
}).strict();
export const GridQuery = z.object({ cohortId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();

const GridStudentOut = z.object({ enrollmentId: z.string(), name: z.string(), state: z.enum(GRID_STATES), failedChecks: z.array(z.enum(SETUP_CHECKS)),
  lastCompletedAt: z.string().nullable(), openQuestions: z.number() }).strict();
export const GridOut = z.object({ cohortId: z.string(), students: z.array(GridStudentOut), counts: z.record(z.string(), z.number()) }).strict();

export function schoolSetupRoutes(store: SetupStore = sqlSetupStore, now: () => Date = () => new Date()): Router {
  const r = Router();

  r.post('/api/board/school/setup', requireSchoolStudent, async (req: Request, res: Response) => {
    const b = SetupBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Send all six setup checks, each once.', error_class: 'ValidationError' }); return; }
    try {
      const s = req.board!.student!;
      await store.upsert(s.enrollmentId, s.cohortId, b.data.checks);
      res.json({ saved: true, allOk: b.data.checks.every((c) => c.ok) });
    } catch (err) { fail(res, err, 'board_school_setup_failed'); }
  });

  r.get('/api/board/school/grid', async (req: Request, res: Response) => {
    if (!req.board?.staff && !req.board?.isApprover) { res.status(403).json({ error: 'The batch grid is for Colaberry staff.', error_class: 'NotAllowed' }); return; }
    const q = GridQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Name the batch: ?cohortId=', error_class: 'ValidationError' }); return; }
    try {
      const students = await batchGrid(q.data.cohortId, store, now());
      const counts = Object.fromEntries(GRID_STATES.map((st) => [st, students.filter((s) => s.state === st).length]));
      sendValidated(res, GridOut, { cohortId: q.data.cohortId, students, counts }, 'board_school_grid');
    } catch (err) { fail(res, err, 'board_school_grid_failed'); }
  });

  return r;
}

export default schoolSetupRoutes();
