/**
 * Client Discovery questions (EP2.1): /api/portal/client/questions. Same guards as every client portal route
 * (requireParticipant + requireClientPortal: the company comes from the session, 404 while the switch is off).
 * Reading is open to every role; saving answers and handing a section on need contributor, and the service
 * adds the per-section rule (assignee or admin).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalRole, requirePortalScreen } from '../services/clientPortal/clientPortalAccess';
import { clientDiscoveryScreen } from '../services/clientPortal/clientDiscovery';
import { saveAnswers, handSection, saveAnswersSchema, handSectionSchema } from '../services/clientPortal/clientDiscoveryWrites';
import { DiscoveryRefused } from '../services/clientPortal/discoveryShared';

const router = Router();
const BASE = '/api/portal/client/questions';

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof DiscoveryRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};
const sid = (req: Request) => z.string().uuid().parse(req.params.sid);

router.get(BASE, requireParticipant, requireClientPortal, requirePortalScreen('questions'),
  route((req) => clientDiscoveryScreen(req.clientPortal!.orgId, req.participant!.sub, req.clientPortal!.portalRole)));
router.put(`${BASE}/sections/:sid/answers`, requireParticipant, requireClientPortal, requirePortalScreen('questions'), requirePortalRole('contributor'),
  route((req) => saveAnswers(req.clientPortal!.orgId, req.participant!.sub, req.clientPortal!.portalRole, sid(req), saveAnswersSchema.parse(req.body))));
router.put(`${BASE}/sections/:sid/assignee`, requireParticipant, requireClientPortal, requirePortalScreen('questions'), requirePortalRole('contributor'),
  route((req) => handSection(req.clientPortal!.orgId, req.participant!.sub, req.clientPortal!.portalRole, sid(req), handSectionSchema.parse(req.body).enrollmentId)));

export default router;
