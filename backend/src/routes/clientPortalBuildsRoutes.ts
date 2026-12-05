/**
 * EV1.3 a Guide client's team builds (the SYNAPSE program): GET /api/portal/client/builds. Same guards as every client
 * portal route (company from the session, 404 while the switch is off), plus the screen guard: a Build or Train client
 * has no builds screen, so this answers 404 for them. Read only for the client.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalScreen } from '../services/clientPortal/clientPortalAccess';
import { clientTeamBuilds } from '../services/clientPortal/clientTeamBuilds';

const router = Router();

router.get('/api/portal/client/builds', requireParticipant, requireClientPortal, requirePortalScreen('builds'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientTeamBuilds(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

export default router;
