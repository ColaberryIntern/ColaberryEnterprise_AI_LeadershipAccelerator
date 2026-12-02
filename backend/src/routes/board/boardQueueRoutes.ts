import { Router } from 'express';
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
 * POST /api/board/queue/tool/:id/build-ticket (CC-20261201-4x3a). Ali: approved tool cards on the board had no next step.
 *
 * The SAME handoff the Enterprise Tool requests page's "Open the build ticket" button runs (prepareToolBuildHandoff), behind the
 * one approver list. Idempotent by the service's own rule: it looks for the ticket already opened for this request first, so a
 * second click returns that ticket instead of opening another. The tool name is read from the request's own detail row at click
 * time (the admin page sends the name it displayed; the board holds no stale copy to guard against).
 *
 *   201 { url, already_open: false }   opened now        200 { url, already_open: true }   one existed
 *   404 no such tool request           409 not approved to build / no detail               502 Basecamp did not take it
 */
const BuildTicketOut = z.object({ url: z.string(), already_open: z.boolean() }).strict();
router.post('/api/board/queue/tool/:id/build-ticket', requireApprover, async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(404).json({ error: 'No such tool request.' }); return; }
  try {
    const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
    const detail = await Detail.findByPk(id.data);
    if (!detail) { res.status(404).json({ error: 'No such tool request.' }); return; }
    const { prepareToolBuildHandoff, requestDeps } = await import('../../services/agentDomain/toolBuildHandoff');
    const { ticketDeps } = await import('../../services/ops/toolBuildHandoffTicket');
    const out = await prepareToolBuildHandoff({ requestId: id.data, toolName: detail.tool_name }, { ...requestDeps(), ...ticketDeps() });
    if (out.kind === 'opened' || out.kind === 'exists') {
      const url = out.handoff.ticket.url;
      if (!url) { res.status(502).json({ error: 'Basecamp did not open the ticket: ' + (out.handoff.ticket.error || 'no reason given'), error_class: 'UpstreamUnavailable' }); return; }
      res.status(out.kind === 'opened' ? 201 : 200);
      sendValidated(res, BuildTicketOut, { url, already_open: out.kind === 'exists' }, 'board_build_ticket');
      return;
    }
    if (out.kind === 'not_found') { res.status(404).json({ error: 'No such tool request.' }); return; }
    const why = out.kind === 'not_approved' ? `This request is ${out.status}. A build ticket is opened once it is approved to build.`
      : out.kind === 'not_a_tool_request' ? 'A build ticket is opened from a tool request.'
        : out.kind === 'no_detail' ? 'This request carries no details, so there is nothing to hand off.'
          : 'The tool name changed while this was open. Refresh and try again.';
    res.status(409).json({ error: why, error_class: 'BuildTicketRefused' });
  } catch (err) { fail(res, err, 'board_build_ticket_failed'); }
});

export default router;
