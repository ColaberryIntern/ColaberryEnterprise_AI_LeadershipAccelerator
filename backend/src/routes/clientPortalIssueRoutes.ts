/**
 * Client Feedback and issues (EP2.5): /api/portal/client/issues. Same guards as every client portal route
 * (requireParticipant + requireClientPortal: the company comes from the session, 404 while the switch is off).
 * Everyone reads; contributors and admins report (a viewer cannot: 403).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalRole } from '../services/clientPortal/clientPortalAccess';
import { clientIssuesScreen } from '../services/clientPortal/clientIssues';
import { reportIssue, reportSchema } from '../services/clientPortal/clientIssueWrites';
import { IssueRefused } from '../services/clientPortal/issueShared';

const router = Router();
const BASE = '/api/portal/client/issues';

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof IssueRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};

router.get(BASE, requireParticipant, requireClientPortal, route((req) => clientIssuesScreen(req.clientPortal!.orgId, req.clientPortal!.portalRole)));
router.post(BASE, requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  route((req) => reportIssue(req.clientPortal!.orgId, req.participant!.sub, reportSchema.parse(req.body))));

export default router;
