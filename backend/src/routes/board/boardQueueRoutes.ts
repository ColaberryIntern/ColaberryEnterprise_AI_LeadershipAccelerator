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

export default router;
