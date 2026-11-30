/**
 * Client side of the Enterprise Client Portal (EP1.1 onward): /api/portal/client/...
 *
 * `portal-status` is the one route that is not behind the per-client switch: the /ai-project page asks
 * it which page to draw, and it answers `{ enabled: false }` (never 404) for anyone whose company has
 * not been opened. Every other route added here goes behind requireParticipant + requireClientPortal,
 * which take the company from the session and answer 404 while the switch is off.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { portalStatusFor } from '../services/clientPortal/clientPortalSwitch';
import { requireClientPortal } from '../services/clientPortal/clientPortalAccess';
import { clientHome } from '../services/clientPortal/clientHome';
import { clientProject } from '../services/clientPortal/clientMilestones';

const router = Router();

router.get('/api/portal/client/portal-status', requireParticipant, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await portalStatusFor(req.participant!.sub));
  } catch (err) {
    next(err);
  }
});

// EP1.2: Home. Demo links inside are short-lived, so never cache.
router.get('/api/portal/client/home', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientHome(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

// EP1.3: Project and demo (client-visible milestones only; demo links are short-lived, so never cache).
router.get('/api/portal/client/project', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientProject(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

export default router;
