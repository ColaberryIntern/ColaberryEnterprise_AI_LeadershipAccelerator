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
import { namesMoreThanOneTool } from '../../services/agentDomain/toolRequestContract';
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
 *   POST /api/board/builder/requests/:id/resubmit     Update & resubmit (requester only, while it waits on them)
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

/**
 * POST /api/board/builder/requests/:id/resubmit (CC-20261201-4x3a, 2026-12-02): "Update & resubmit". The intern who filed a
 * request edits it while it is waiting on them (sent back, or the team asked on its thread), and it returns to the approver.
 * services/board/requestResubmit: one transaction, the row locked, a message recording old and new text of every change.
 *
 *   200 { changed, parts, stage: 'you' }   400 invalid body / unknown field / nothing changed / not a tool
 *   403 an approver who is not the requester   404 not yours or no such request   409 not waiting on you   500 logged
 */
const text = (max: number) => z.string().trim().min(1).max(max);
const list = z.array(z.string().trim().min(1).max(300)).max(30);
const ResubmitBody = z.object({
  title: z.string().trim().min(3).max(300).optional(),
  description: z.string().trim().max(8000).optional(),
  tool_request: z.object({
    tool_name: text(200).refine((v) => !namesMoreThanOneTool(v), 'Name ONE tool. A request that names several is several requests.'),
    purpose: text(2000), capability_id: text(200), task_unblocked: text(2000), task_key: text(200), manual_today: text(2000),
    needed_by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'needed_by is a date, YYYY-MM-DD.'), reversibility_note: text(2000),
    reads: list, produces: list, touches: list, inputs: list,
  }).strict().partial().optional(),
}).strict();
const ResubmitOut = z.object({ changed: z.array(z.string()), parts: z.number().int().positive(), stage: z.literal('you') }).strict();

router.post('/api/board/builder/requests/:id/resubmit', requireOwnRequestOrApprover, async (req, res) => {
  const body = ResubmitBody.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ error: body.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), error_class: 'ValidationError' });
    return;
  }
  try {
    const { resubmitRequest } = await import('../../services/board/requestResubmit');
    const out = await resubmitRequest(String(req.params.id), req.board!.email, body.data);
    if (out.kind === 'resubmitted') { sendValidated(res, ResubmitOut, { changed: out.changed, parts: out.parts, stage: 'you' }, 'board_request_resubmit'); return; }
    const status = { not_found: 404, not_requester: 403, not_waiting: 409, nothing_changed: 400, invalid: 400 }[out.kind];
    res.status(status).json({ error: out.message, error_class: 'ResubmitRefused' });
  } catch (err) { fail(res, err, 'board_request_resubmit_failed'); }
});

export default router;
