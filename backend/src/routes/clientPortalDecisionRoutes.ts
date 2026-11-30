/**
 * Client Decision log (EP2.4): /api/portal/client/decisions. Same guards as every client portal route
 * (requireParticipant + requireClientPortal: the company comes from the session, 404 while the switch is off).
 * Everyone reads; contributors and admins answer (a viewer cannot: 403).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalRole } from '../services/clientPortal/clientPortalAccess';
import { clientDecisionScreen } from '../services/clientPortal/clientDecisions';
import { answerDecision, answerSchema } from '../services/clientPortal/clientDecisionWrites';
import { DecisionRefused } from '../services/clientPortal/decisionShared';

const router = Router();
const BASE = '/api/portal/client/decisions';

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof DecisionRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};

router.get(BASE, requireParticipant, requireClientPortal, route((req) => clientDecisionScreen(req.clientPortal!.orgId, req.clientPortal!.portalRole)));
router.post(`${BASE}/:did/answer`, requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  route((req) => answerDecision(req.clientPortal!.orgId, req.participant!.sub, z.string().uuid().parse(req.params.did), answerSchema.parse(req.body))));

export default router;
