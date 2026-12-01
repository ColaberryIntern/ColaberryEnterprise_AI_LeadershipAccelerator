import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { sequelize } from '../../config/database';
import { handleFileChangeRequest } from '../../controllers/agentChangeRequestController';
import { ActorNotResolvedError, listMyChangeRequests } from '../../services/agentDomain/agentChangeRequestService';
import { trackAgentRequest } from '../../services/board/boardTrack';
import { handleDraftToolRequest } from '../../controllers/toolRequestDraftController';
import { handleListToolRequestMessages, handlePostToolRequestMessage } from '../../controllers/toolRequestConversationController';
import { handleListToolRequestDecisions } from '../../controllers/toolRequestDecisionController';
import { loadMyDomains, resolveOwnerIdentityIds } from '../../services/agentDomain/agentDomainProvisionedReader';
import { listCandidates } from '../../services/agentDomain/candidateService';
import { resolveRecordedHumans } from '../../services/agentDomain/recordedHumans';
import { loadStories, storyPrompt } from '../../services/board/boardStories';
import { sendValidated } from '../campusRoutes';
import { asBoardPerson, fail, requireBuilder } from './boardRouteKit';
import { AgentTrackOut } from './boardSchemas';

/**
 * Agent Building on the Tab Board (TB1.2, CC-20261130-u0st). Every route here sits behind the board sign-in.
 *
 *   GET  /api/board/builder                           your domains, their capability-ladder stories (one is your turn),
 *                                                     each with its Claude Code prompt, plus your candidates and their
 *                                                     next step (candidateFlow.nextStep via listCandidates)
 *   GET  /api/board/builder/requests                  your change/tool requests (listMyChangeRequests), each with
 *                                                     where it stands + whose turn (boardTrack, describeWhereItStands)
 *   POST /api/board/builder/requests                  file one                    -> handleFileChangeRequest
 *   POST /api/board/builder/requests/draft            draft a tool request        -> handleDraftToolRequest
 *   GET  /api/board/builder/requests/:id/decisions    decisions on YOUR request   -> handleListToolRequestDecisions
 *   GET  /api/board/builder/requests/:id/messages     the conversation            -> handleListToolRequestMessages
 *   POST /api/board/builder/requests/:id/messages     reply                       -> handlePostToolRequestMessage
 *
 * Gates (each reproduces today's admin route; see boardRouteKit): filing, drafting and listing are builder-only, and the
 * services still refuse a domain you do not own. Decisions and messages are open to the REQUESTER of that row or an
 * approver; today they are admin-only, and opening them to the requester is the one widening this build makes (spec
 * item 2: builders could not read replies in the product). Anyone else gets a 404, never a hint the row exists.
 * (Logged deviation from plan.md, which said 403: a 403 would confirm the request id exists, so it is 404 like the
 * services' own ChangeRequestNotFoundError.)
 */
const router = Router();
const Id = z.string().uuid();

const Story = z.object({
  id: z.string(), projectId: z.string(), storyId: z.string().nullable(), title: z.string(), status: z.string(), position: z.number(),
  verified: z.boolean(), verifiedAt: z.string().nullable(), dueOn: z.string().nullable(), blockedBy: z.array(z.string()),
  release: z.string().nullable(), isTurn: z.boolean(), prompt: z.string(),
}).strict();
const BuilderOut = z.object({
  domains: z.array(z.object({ key: z.string(), stage: z.string().nullable(), projectId: z.string(), stories: z.array(Story) }).strict()),
  candidates: z.array(z.unknown()),
  reason: z.string(),
}).strict();

router.get('/api/board/builder', requireBuilder, async (req, res) => {
  try {
    const email = req.board!.email;
    const rows = await loadMyDomains(sequelize, email, await resolveOwnerIdentityIds(sequelize, email));
    const [stories, cands] = await Promise.all([
      loadStories(rows.map((r) => String(r.student_project_id))),
      listCandidates(rows.map((r) => String(r.domain_key))),
    ]);
    const domains = rows.map((r) => ({
      key: String(r.domain_key), stage: r.stage, projectId: String(r.student_project_id),
      stories: (stories.get(String(r.student_project_id)) ?? []).map((s) => ({ ...s, prompt: storyPrompt(s, { program: 'agent', projectLabel: String(r.domain_key) }) })),
    }));
    sendValidated(res, BuilderOut, { domains, candidates: cands.candidates as unknown[], reason: cands.reason }, 'board_builder');
  } catch (err) { fail(res, err, 'board_builder_failed'); }
});

/**
 * The "new reply" signal for a list of requests. A failed read costs the signal, never the list: the builder still
 * sees every request, and the next poll tries again.
 */
async function lastMessagesOrNone(requesterOf: Map<string, string>) {
  try {
    const { loadLastMessages } = await import('../../services/board/boardReplies');
    return await loadLastMessages(requesterOf);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_last_messages_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { requests: requesterOf.size } }));
    return new Map<string, never>();
  }
}

router.get('/api/board/builder/requests', requireBuilder, async (req, res) => {
  try {
    const rows = await listMyChangeRequests(sequelize, req.board!.email);
    const last = await lastMessagesOrNone(new Map(rows.map((r) => [String(r.id), r.requested_by_identity])));
    const requests = await Promise.all(rows.map((r) => trackAgentRequest(r, { withMessages: false, lastMessage: last.get(String(r.id)) ?? null })));
    sendValidated(res, z.object({ requests: z.array(AgentTrackOut) }).strict(), { requests }, 'board_builder_requests');
  } catch (err) {
    if (err instanceof ActorNotResolvedError) { res.status(403).json({ error: err.message, error_class: 'ActorNotResolvedError' }); return; }
    fail(res, err, 'board_builder_requests_failed');
  }
});
router.post('/api/board/builder/requests/draft', requireBuilder, asBoardPerson(handleDraftToolRequest));
router.post('/api/board/builder/requests', requireBuilder, asBoardPerson(handleFileChangeRequest));

/** The requester of THIS row, or an approver. Anyone else: 404, the same answer as a row that does not exist. */
export async function requireOwnRequestOrApprover(req: Request, res: Response, next: NextFunction): Promise<void> {
  const notFound = () => res.status(404).json({ error: 'No such request of yours.', error_class: 'ChangeRequestNotFoundError' });
  const id = Id.safeParse(req.params.id);
  if (!id.success) { notFound(); return; }
  if (req.board!.isApprover) { next(); return; }
  try {
    const { default: AgentDomainChangeRequest } = await import('../../models/AgentDomainChangeRequest');
    // `any`: only `requested_by_identity` is read, and the model's attribute type is a plain string there.
    const row: any = await AgentDomainChangeRequest.findByPk(id.data, { attributes: ['id', 'requested_by_identity'] });
    if (!row) { notFound(); return; }
    const mine = await resolveRecordedHumans(sequelize, req.board!.email);
    if (!mine.includes(String(row.requested_by_identity))) { notFound(); return; }
    next();
  } catch (err) { fail(res, err, 'board_request_owner_check_failed'); }
}

router.get('/api/board/builder/requests/:id/decisions', requireOwnRequestOrApprover, asBoardPerson(handleListToolRequestDecisions));
router.get('/api/board/builder/requests/:id/messages', requireOwnRequestOrApprover, asBoardPerson(handleListToolRequestMessages));
router.post('/api/board/builder/requests/:id/messages', requireOwnRequestOrApprover, asBoardPerson(handlePostToolRequestMessage));

export default router;
