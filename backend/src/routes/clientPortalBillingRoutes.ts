/**
 * Client Contract and billing (EP3.1): GET /api/portal/client/billing. Read only for every portal role (staff enter
 * billing, M0 Q5). Same guards as every client portal route: the company comes from the session, 404 while off.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal } from '../services/clientPortal/clientPortalAccess';
import { clientBilling } from '../services/clientPortal/clientBilling';

const router = Router();

router.get('/api/portal/client/billing', requireParticipant, requireClientPortal, async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await clientBilling(req.clientPortal!.orgId));
  } catch (err) {
    next(err);
  }
});

export default router;
