import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireCareerPrep } from './careerPrepRoutes';
import { logFailure, sendValidated } from './campusRoutes';
import {
  AssignmentNotFoundError, availableSimulation, availableSimulations, getAssignment, setSelfChecks, startAssignment,
} from '../services/careerPrep/assignments';

/**
 * Career Prep job simulations, Release 1: the student's assignments.
 *
 *   GET /api/portal/career-prep/assignments                 the simulations this student may open, each with their progress
 *   POST /api/portal/career-prep/assignments/:id/start      start or resume the on-camera defense (same session every time)
 *   PUT /api/portal/career-prep/assignments/:id/checks      body { checked: [index] }: the self-checks the student ticked
 *
 * Behind the same two gates as every Career Prep route (a participant session, Career Prep on for that enrollment; 404
 * otherwise). The enrollment comes only from the token. A simulation the student may not open is 404, so its existence
 * does not leak. The answers themselves go through the existing attempt routes (sessions/:id/attempts) with the
 * assignment's session id. Failure: a database error is an honest 500 with nothing half-written.
 */
const Question = z.object({ index: z.number().int(), asker: z.string(), text: z.string(), evidence: z.string(), answered: z.boolean(), goodAnswer: z.array(z.string()).nullable() }).strict();
export const AssignmentShape = z.object({
  id: z.string(), title: z.string(), role: z.string(), summary: z.string(), fictionNote: z.string(), path: z.string(),
  exercises: z.array(z.object({ name: z.string(), does: z.string() }).strict()),
  questions: z.array(Question),
  selfChecks: z.array(z.object({ index: z.number().int(), text: z.string(), checked: z.boolean() }).strict()),
  sessionId: z.string().nullable(), startedAt: z.string().datetime().nullable(), completedAt: z.string().datetime().nullable(),
  answered: z.number().int(), total: z.number().int(),
}).strict();
export const AssignmentsResponse = z.object({ assignments: z.array(AssignmentShape) }).strict();
export const AssignmentResponse = z.object({ assignment: AssignmentShape }).strict();

const NoQuery = z.object({}).strict();
const Params = z.object({ id: z.string().regex(/^[a-z0-9-]{3,40}$/) }).strict();
const ChecksBody = z.object({ checked: z.array(z.number().int().min(0).max(19)).max(20) }).strict();

export async function listAssignments(req: Request, res: Response): Promise<void> {
  if (!NoQuery.safeParse(req.query).success) { res.status(400).json({ error: 'This list takes no parameters.' }); return; }
  try {
    const e = req.participant!.sub;
    const sims = await availableSimulations(e);
    const assignments = await Promise.all(sims.map((s) => getAssignment(e, s)));
    sendValidated(res, AssignmentsResponse, { assignments }, 'career_prep_assignments');
  } catch (err) {
    logFailure('career_prep_assignments_failed', err);
    res.status(500).json({ error: 'Could not load your assignments. Try again in a moment.' });
  }
}

export async function postStartAssignment(req: Request, res: Response): Promise<void> {
  const p = Params.safeParse(req.params);
  if (!p.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const e = req.participant!.sub;
    const assignment = await startAssignment(e, await availableSimulation(e, p.data.id));
    sendValidated(res, AssignmentResponse, { assignment }, 'career_prep_assignment_start');
  } catch (err) {
    if (err instanceof AssignmentNotFoundError) { res.status(404).json({ error: 'Not found' }); return; }
    logFailure('career_prep_assignment_start_failed', err);
    res.status(500).json({ error: 'Could not start the assignment. Try again in a moment.' });
  }
}

export async function putAssignmentChecks(req: Request, res: Response): Promise<void> {
  const p = Params.safeParse(req.params);
  if (!p.success) { res.status(404).json({ error: 'Not found' }); return; }
  const b = ChecksBody.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Send the ticked items as a list of numbers.' }); return; }
  try {
    const e = req.participant!.sub;
    const assignment = await setSelfChecks(e, await availableSimulation(e, p.data.id), b.data.checked);
    sendValidated(res, AssignmentResponse, { assignment }, 'career_prep_assignment_checks');
  } catch (err) {
    if (err instanceof AssignmentNotFoundError) { res.status(404).json({ error: 'Not found' }); return; }
    logFailure('career_prep_assignment_checks_failed', err);
    res.status(500).json({ error: 'Could not save your ticks. Try again in a moment.' });
  }
}

const router = Router();
router.get('/api/portal/career-prep/assignments', requireParticipant, requireCareerPrep, listAssignments);
router.post('/api/portal/career-prep/assignments/:id/start', requireParticipant, requireCareerPrep, postStartAssignment);
router.put('/api/portal/career-prep/assignments/:id/checks', requireParticipant, requireCareerPrep, putAssignmentChecks);
export default router;
