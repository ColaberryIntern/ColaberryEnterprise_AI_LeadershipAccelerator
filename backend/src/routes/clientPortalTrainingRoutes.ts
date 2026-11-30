/**
 * Client AI training (EP3.2): /api/portal/client/training. Same guards as every client portal route (the company comes
 * from the session, 404 while the switch is off). Everyone reads; only a portal admin invites a colleague.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalRole } from '../services/clientPortal/clientPortalAccess';
import { clientTrainingScreen } from '../services/clientPortal/clientTraining';
import { requestTrainingInvite, inviteSchema } from '../services/clientPortal/clientTrainingWrites';
import { TrainingRefused } from '../services/clientPortal/trainingShared';

const router = Router();
const BASE = '/api/portal/client/training';

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof TrainingRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};

router.get(BASE, requireParticipant, requireClientPortal, route((req) => clientTrainingScreen(req.clientPortal!.orgId, req.clientPortal!.portalRole)));
router.post(`${BASE}/invites`, requireParticipant, requireClientPortal, requirePortalRole('admin'),
  route((req) => requestTrainingInvite(req.clientPortal!.orgId, req.participant!.sub, inviteSchema.parse(req.body))));

export default router;
