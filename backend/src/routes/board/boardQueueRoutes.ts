import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { handleDecideChangeRequest } from '../../controllers/agentChangeRequestController';
import { handleDecideToolRequest } from '../../controllers/toolRequestDecisionController';
import { loadQueue } from '../../services/board/boardQueue';
import { libraryQueueItems } from '../../services/library/libraryQueue';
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

// LB2.5: `library` items and their `library` field appear only with ?shares=1 (C3).
const LibraryInfo = z.object({ itemId: z.string(), type: z.enum(['skill', 'prompt']), update: z.boolean(), warnings: z.number() }).strict();
const Item = z.object({ kind: z.enum(['tool', 'change', 'gov_need', 'library']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(), context: z.string(),
  waitingSince: z.string().nullable(), hoursWaiting: z.number().nullable(), stale: z.boolean(), decide: z.string(),
  lastMessage: LastMessageOut.nullable().optional(), ticketUrl: z.string().nullable().optional(), library: LibraryInfo.optional() }).strict();
// CC-20261201-4x3a: decided requests the requester answered after the decision.
const Reply = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), repliedAt: z.string() }).strict();
// CC-20261201-4x3a: every intern request in motion or changed in 30 days, with its derived stage.
const AllItem = z.object({ kind: z.enum(['tool', 'change']), id: z.string(), title: z.string(), from: z.string(), fromName: z.string().optional(),
  context: z.string(), status: z.string(), stage: z.enum(['you', 'intern', 'build', 'closed']), requestedAt: z.string().nullable(),
  changedAt: z.string().nullable(), lastMessage: LastMessageOut.nullable(), ticketUrl: z.string().nullable().optional() }).strict();
// 2026-12-02: one card per live gov contract (Needs you; priority at 5 days or fewer).
const GovCard = z.object({ projectId: z.string(), title: z.string(), agency: z.string().nullable(), stage: z.string(), closeDate: z.string().nullable(),
  daysLeft: z.number().nullable(), priority: z.boolean(), interns: z.array(z.string()), ticketUrl: z.string().nullable() }).strict();
const QueueOut = z.object({ items: z.array(Item), staleCount: z.number(), replies: z.array(Reply), all: z.array(AllItem), gov: z.array(GovCard),
  elsewhere: z.array(z.object({ label: z.string(), url: z.string() }).strict()) }).strict();

/**
 * LB2.5 (C3): Library shares are added ONLY when the board says it shows them, with `?shares=1`, and only for the Library
 * approver (libraryQueueItems returns none for anyone else). Board 1.28.x and 1.39.0 never send it, so they get exactly the
 * response they get today: an unknown kind would show them a gov "Answer" button. Any other value is ignored.
 */
router.get('/api/board/queue', requireApprover, async (req, res) => {
  const shares = req.query.shares === '1';
  try {
    const out = shares ? await loadQueue(req.board!, Date.now(), (who) => libraryQueueItems(who)) : await loadQueue(req.board!);
    sendValidated(res, QueueOut, out, 'board_queue');
  } catch (err) { fail(res, err, 'board_queue_failed'); }
});

router.post('/api/board/queue/tool/:id/decide', requireApprover, asBoardPerson(handleDecideToolRequest));
router.post('/api/board/queue/change/:id/decide', requireApprover, asBoardPerson(handleDecideChangeRequest));

/**
 * POST /api/board/queue/{tool|change}/:id/ticket (CC-20261201-4x3a, 2026-12-02). The ONE Basecamp ticket for an intern
 * request, opened the first time an approver opens the request, at ANY status: in the internship project's "Intern
 * Requests" list (Tools / Change Requests groups), assigned to the intern + the approver who opened it, the intern
 * following, a scope line first (services/board/requestTicket). Approvers only. Idempotent: the stored (or an older,
 * adopted) ticket is returned and nothing is opened twice. Nothing is posted on the request's thread: the link is served
 * as `ticketUrl` on the queue, the all-requests list and the tracker instead.
 * `.../build-ticket` is the same handler under its first name (Tab Board 1.37-1.38 call it), kept so an older board works.
 *
 *   201 { url, already_open: false, follower, missing }   200 { url, already_open: true, follower: null, missing: [] }
 *   404 unknown request / bad id   409 wrong kind   502 Basecamp did not take it   500 logged
 */
const TicketOut = z.object({ url: z.string(), already_open: z.boolean(), follower: z.boolean().nullable(), missing: z.array(z.string()) }).strict();
const requestTicket = (kind: 'tool' | 'change') => async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'No such request.' }); return; }
  try {
    const { ensureRequestTicket } = await import('../../services/board/requestTicket');
    const out = await ensureRequestTicket(kind, id.data, req.board!.email);
    if (out.kind === 'opened' || out.kind === 'exists') {
      res.status(out.kind === 'opened' ? 201 : 200);
      sendValidated(res, TicketOut, { url: out.url, already_open: out.kind === 'exists', follower: out.follower, missing: out.missing }, 'board_request_ticket');
      return;
    }
    const status = out.kind === 'not_found' ? 404 : out.kind === 'failed' ? 502 : 409;
    res.status(status).json({ error: 'message' in out ? out.message : 'Refused.', error_class: out.kind === 'failed' ? 'UpstreamUnavailable' : 'TicketRefused' });
  } catch (err) { fail(res, err, 'board_request_ticket_failed'); }
};
router.post('/api/board/queue/tool/:id/ticket', requireApprover, requestTicket('tool'));
router.post('/api/board/queue/change/:id/ticket', requireApprover, requestTicket('change'));
router.post('/api/board/queue/tool/:id/build-ticket', requireApprover, requestTicket('tool'));
router.post('/api/board/queue/change/:id/build-ticket', requireApprover, requestTicket('change'));

export default router;
