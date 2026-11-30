/**
 * Client Proposal room (EP2.2): /api/portal/client/proposal. Same guards as every client portal route
 * (requireParticipant + requireClientPortal: the company comes from the session, 404 while the switch is off).
 * Everyone reads; contributors and admins ask a question on a section; only a portal admin accepts (it commits
 * the company: owners and managers are always portal admins).
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireParticipant } from '../middlewares/participantAuth';
import { requireClientPortal, requirePortalRole } from '../services/clientPortal/clientPortalAccess';
import { clientProposalScreen } from '../services/clientPortal/clientProposal';
import { addClientComment, acceptProposal, commentSchema, acceptSchema } from '../services/clientPortal/clientProposalWrites';
import { ProposalRefused } from '../services/clientPortal/proposalShared';

const router = Router();
const BASE = '/api/portal/client/proposal';

const route = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await fn(req));
  } catch (err) {
    if (err instanceof z.ZodError) { res.status(400).json({ error: 'Invalid request', issues: err.issues }); return; }
    if (err instanceof ProposalRefused) { res.status(err.status).json({ error: err.message }); return; }
    next(err);
  }
};
const pid = (req: Request) => z.string().uuid().parse(req.params.pid);

router.get(BASE, requireParticipant, requireClientPortal, route((req) => clientProposalScreen(req.clientPortal!.orgId, req.clientPortal!.portalRole)));
router.post(`${BASE}/:pid/comments`, requireParticipant, requireClientPortal, requirePortalRole('contributor'),
  route((req) => addClientComment(req.clientPortal!.orgId, req.participant!.sub, pid(req), commentSchema.parse(req.body))));
router.post(`${BASE}/:pid/accept`, requireParticipant, requireClientPortal, requirePortalRole('admin'),
  route((req) => acceptProposal(req.clientPortal!.orgId, req.participant!.sub, pid(req), acceptSchema.parse(req.body))));

export default router;
