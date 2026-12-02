import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { handleDecideChangeRequest } from '../../controllers/agentChangeRequestController';
import { handleDecideToolRequest } from '../../controllers/toolRequestDecisionController';
import { loadQueue } from '../../services/board/boardQueue';
import { sendValidated } from '../campusRoutes';
import { LastMessageOut } from './boardSchemas';
import { asBoardPerson, fail, requireApprover } from './boardRouteKit';

/**
 * The approver's queue on the Tab Board (TB1.4, CC-20261130-u0st). Approvers only (TOOL_GRANT_APPROVERS: Ali + Kes).
 *
 *   GET  /api/board/queue                       everything waiting on an approver, stale (48 h+) first, then oldest
 *   POST /api/board/queue/tool/:id/decide       -> handleDecideToolRequest   (approve_to_build | assign_existing_tool |
 *                                                                              send_back(missing_field) | deny)
 *   POST /api/board/queue/change/:id/decide     -> handleDecideChangeRequest
 * Gov needs are answered at /api/board/gov/:projectId/needs/:key/resolve, which gives an approver canApprove.
 *
 * Gate: today's decide routes are requireAdmin; here it is the ONE approver list. The services keep their own rules on
 * top (a recorded human, never the requester, a locked row so a double decision is a 409), so the board adds a gate and
 * removes none.
 */
const router = Router();

const Item = z.object({ kind: z.enum(['tool', 'change', 'gov_need']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(), context: z.string(),
  waitingSince: z.string().nullable(), hoursWaiting: z.number().nullable(), stale: z.boolean(), decide: z.string(),
  lastMessage: LastMessageOut.nullable().optional() }).strict();
// CC-20261201-4x3a: decided requests the requester answered after the decision.
const Reply = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), repliedAt: z.string() }).strict();
// CC-20261201-4x3a: every intern request in motion or changed in 30 days, with its derived stage.
const AllItem = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), stage: z.enum(['you', 'intern', 'build', 'closed']), requestedAt: z.string().nullable(),
  changedAt: z.string().nullable(), lastMessage: LastMessageOut.nullable() }).strict();
const QueueOut = z.object({ items: z.array(Item), staleCount: z.number(), replies: z.array(Reply), all: z.array(AllItem),
  elsewhere: z.array(z.object({ label: z.string(), url: z.string() }).strict()) }).strict();

router.get('/api/board/queue', requireApprover, async (req, res) => {
  try { sendValidated(res, QueueOut, await loadQueue(req.board!), 'board_queue'); } catch (err) { fail(res, err, 'board_queue_failed'); }
});

router.post('/api/board/queue/tool/:id/decide', requireApprover, asBoardPerson(handleDecideToolRequest));
router.post('/api/board/queue/change/:id/decide', requireApprover, asBoardPerson(handleDecideChangeRequest));

/**
 * POST /api/board/queue/{tool|change}/:id/build-ticket (CC-20261201-4x3a). The ticket for an APPROVED intern request, in the
 * internship project's "Intern Requests" list (Tools / Change Requests groups), assigned to Ali with the intern following
 * (services/board/requestTicket + services/ops/internRequestTickets). Approvers only. Idempotent: an existing ticket is
 * returned and nothing is opened or posted twice. When a ticket is opened now, its link is posted on the request's thread.
 *
 *   201 { url, already_open: false, follower }   200 { url, already_open: true, follower: null }
 *   404 unknown request / bad id   409 not approved, wrong kind or no detail   502 Basecamp did not take it   500 logged
 */
const BuildTicketOut = z.object({ url: z.string(), already_open: z.boolean(), follower: z.boolean().nullable() }).strict();
const buildTicket = (kind: 'tool' | 'change') => async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'No such request.' }); return; }
  try {
    const { openRequestTicket } = await import('../../services/board/requestTicket');
    const out = await openRequestTicket(kind, id.data, req.board!.email);
    if (out.kind === 'opened' || out.kind === 'exists') {
      res.status(out.kind === 'opened' ? 201 : 200);
      sendValidated(res, BuildTicketOut, { url: out.url, already_open: out.kind === 'exists', follower: out.follower }, 'board_build_ticket');
      return;
    }
    const status = out.kind === 'not_found' ? 404 : out.kind === 'failed' ? 502 : 409;
    res.status(status).json({ error: 'message' in out ? out.message : 'Refused.', error_class: out.kind === 'failed' ? 'UpstreamUnavailable' : 'BuildTicketRefused' });
  } catch (err) { fail(res, err, 'board_build_ticket_failed'); }
};
router.post('/api/board/queue/tool/:id/build-ticket', requireApprover, buildTicket('tool'));
router.post('/api/board/queue/change/:id/build-ticket', requireApprover, buildTicket('change'));

export default router;
