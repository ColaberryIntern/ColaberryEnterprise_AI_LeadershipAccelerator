import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { QueryTypes } from 'sequelize';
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
import { foldReadySteps, loadStories, storyPrompt } from '../../services/board/boardStories';
import { buildWorkTabs, commandCenterLink, gateOnRepo, type CapabilityLike, type ProjectRepo } from '../../services/board/workTabs';
import { ToolRequestPayloadSchema } from '../../schemas/agentToolRequestSchema';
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
const Stage = z.object({ key: z.string(), label: z.string(), state: z.enum(['done', 'current', 'todo']), stories: z.number(), verified: z.number() }).strict();
const WorkTabOut = z.object({ id: z.string(), kind: z.enum(['story000', 'research', 'capability']), title: z.string(), open: z.boolean(), why: z.string().nullable(),
  finished: z.boolean(), prompt: z.string(), proposalId: z.string().nullable(), capabilityKey: z.string().nullable(), tracker: z.array(Stage).nullable(),
  stage: z.string().nullable(), paused: z.string().nullable(), storyTaskId: z.string().nullable() }).strict();
const BuilderOut = z.object({
  domains: z.array(z.object({ key: z.string(), stage: z.string().nullable(), projectId: z.string(), stories: z.array(Story),
    // AB3.1-AB3.3 (1.71.0): the three kinds of work tab with their gates, and STORY-000's Command Center link once verified.
    workTabs: z.array(WorkTabOut), commandCenterUrl: z.string().nullable(),
    // 2026-12-13: the project's own GitHub repo; null = none linked (or the read failed), and every unfinished work tab is closed.
    repo: z.object({ name: z.string(), url: z.string() }).nullable() }).strict()),
  candidates: z.array(z.unknown()),
  reason: z.string(),
}).strict();

router.get('/api/board/builder', requireBuilder, async (req, res) => {
  try {
    const email = req.board!.email;
    const rows = await loadMyDomains(sequelize, email, await resolveOwnerIdentityIds(sequelize, email));
    const [stories, cands, caps, ccUrls, projectRepos] = await Promise.all([
      loadStories(rows.map((r) => String(r.student_project_id))),
      listCandidates(rows.map((r) => String(r.domain_key))),
      capabilitiesOrNone(rows.map((r) => String(r.domain_key))),
      commandCentersOrNone(rows.map((r) => String(r.student_project_id))),
      projectReposOrUnknown(rows.map((r) => String(r.student_project_id))),
    ]);
    // IC1.4: the prompt names the project's repo; IC1.5: the L0 getting-ready steps of a capability show as one row.
    const domains = rows.map((r) => {
      const key = String(r.domain_key), list = stories.get(String(r.student_project_id)) ?? [];
      const repo: ProjectRepo = projectRepos === 'unknown' ? 'unknown' : projectRepos.get(String(r.student_project_id)) ?? 'none';
      // Only the project's OWN repo is ever named. The builder's other repos are never a fallback: an unlinked project used
      // to send Claude to an unrelated one (board request d62e4cbe, 2026-12-15).
      const own = typeof repo === 'object' ? [repo] : repo === 'none' ? [] : undefined;
      const workTabs = gateOnRepo(buildWorkTabs(key, list, caps.filter((c) => c.domainKey === key), own, (s) => storyPrompt(s, { program: 'agent', projectLabel: key, repos: own })), repo);
      const s000 = workTabs.find((t) => t.kind === 'story000');
      return {
        key, stage: r.stage, projectId: String(r.student_project_id),
        stories: foldReadySteps(list.map((s) => ({ ...s, prompt: storyPrompt(s, { program: 'agent', projectLabel: key, repos: own }) }))),
        workTabs, commandCenterUrl: commandCenterLink(!!s000?.finished, ccUrls.get(String(r.student_project_id))),
        repo: typeof repo === 'object' ? repo : null,
      };
    });
    sendValidated(res, BuilderOut, { domains, candidates: cands.candidates as unknown[], reason: cands.reason }, 'board_builder');
  } catch (err) { fail(res, err, 'board_builder_failed'); }
});

/** The domains' capability proposals with their decisions. A failed read costs the capability tabs, never the page (logged). */
async function capabilitiesOrNone(domains: string[]): Promise<Array<CapabilityLike & { domainKey: string }>> {
  try {
    const { sqlProposalStore } = await import('../../services/agentDomain/capabilityProposalStore');
    const rows = await sqlProposalStore.list(domains);
    const decisions = await sqlProposalStore.decisions(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, decisions: decisions.get(r.id) ?? [] }));
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_builder_capabilities_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return [];
  }
}

/**
 * Each project's own GitHub repo (github_connections.project_id, one repo per project). A failed read is 'unknown', which
 * closes the work tabs too (fail closed: no agent work starts unless its repo is confirmed), and is logged.
 */
async function projectReposOrUnknown(projectIds: string[]): Promise<Map<string, { name: string; url: string }> | 'unknown'> {
  if (!projectIds.length) return new Map();
  try {
    const { reposForProjects } = await import('../../services/board/boardPresence');
    const found = await reposForProjects(projectIds);
    return found instanceof Map ? found : 'unknown';
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_builder_project_repo_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
    return 'unknown';
  }
}

/** Each project's Command Center address (projects.project_variables.command_center_url). A failed read: none shown (logged). */
async function commandCentersOrNone(projectIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!projectIds.length) return out;
  try {
    const rows = (await sequelize.query(`SELECT id::text AS "id", NULLIF(project_variables->>'command_center_url', '') AS "url" FROM projects WHERE id IN (:ids)`,
      { replacements: { ids: projectIds }, type: QueryTypes.SELECT })) as Array<{ id: string; url: string | null }>;
    for (const r of rows) if (r.url) out.set(r.id, r.url);
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_builder_command_center_failed', outcome: 'failure', error_class: (err as Error)?.constructor?.name ?? 'UnknownError' }));
  }
  return out;
}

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
router.post('/api/board/builder/requests', requireBuilder, withCapability, asBoardPerson(handleFileChangeRequest));

/**
 * AB4.1 (1.71.0): a request may name the capability it is for (`capability_key`). It must be one this domain is building or
 * has delivered (approved by the manager and Ali); anything else is a 400 and nothing is filed. The key is taken off the body
 * (the filing schema is strict and unchanged) and linked the moment the 201 leaves, before its Basecamp ticket opens.
 */
export async function withCapability(req: Request, res: Response, next: NextFunction): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.capability_key === undefined) { next(); return; }
  const key = z.string().trim().min(3).max(200).safeParse(body.capability_key);
  const domain = typeof body.domain_key === 'string' ? body.domain_key : '';
  delete body.capability_key;
  if (!key.success || !domain) { res.status(400).json({ error: 'Name the capability this request is for.', error_class: 'ValidationError' }); return; }
  try {
    const { sqlProposalStore } = await import('../../services/agentDomain/capabilityProposalStore');
    const cap = (await sqlProposalStore.list([domain])).find((p) => p.capabilityKey === key.data && (p.status === 'approved' || p.status === 'delivered'));
    if (!cap) { res.status(400).json({ error: 'That capability is not approved for this domain, so nothing was filed.', error_class: 'CapabilityNotApproved' }); return; }
    const { linkRequest } = await import('../../services/board/capabilityRequests');
    const send = res.json.bind(res);
    res.json = ((out: unknown) => {
      const id = res.statusCode === 201 && out && typeof out === 'object' ? (out as { id?: unknown }).id : undefined;
      if (id) linkRequest(String(id), domain, key.data).catch(() => undefined); // logged inside; the request stands
      return send(out);
    }) as Response['json'];
    next();
  } catch (err) { fail(res, err, 'board_request_capability_failed'); }
}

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
 *   200 { changed, parts, stage: 'you' }   400 invalid body / unknown field / a filing rule the edit breaks / nothing changed
 *   403 an approver who is not the requester   404 not yours or no such request   409 not waiting on you   500 logged
 */
// The tool form is parsed by THE FILING SCHEMA (limits, task_key lowercasing), minus the agent, which is not editable here.
const ResubmitBody = z.object({
  title: z.string().trim().min(3).max(300).optional(),
  description: z.string().trim().max(8000).optional(),
  tool_request: ToolRequestPayloadSchema.omit({ agent_id: true }).optional(),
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

/**
 * POST /api/board/builder/requests/:id/close (Basecamp 10604723940): an approved request whose work is live stops reading
 * "Being built". The person who filed it, or an approver. services/board/requestClose records the hand-over.
 *
 *   200 { closed: true, already }   400 bad body   404 not yours or no such request   409 not approved   500 logged
 */
const CloseBody = z.object({ note: z.string().trim().max(500).optional() }).strict();
const CloseOut = z.object({ closed: z.literal(true), already: z.boolean() }).strict();
router.post('/api/board/builder/requests/:id/close', requireOwnRequestOrApprover, async (req, res) => {
  const body = CloseBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Send at most a note (500 characters).', error_class: 'ValidationError' }); return; }
  try {
    const { closeRequest } = await import('../../services/board/requestClose');
    const out = await closeRequest(String(req.params.id), req.board!.email, body.data.note || null);
    if (out.kind === 'closed' || out.kind === 'already') { sendValidated(res, CloseOut, { closed: true, already: out.kind === 'already' }, 'board_request_close'); return; }
    res.status({ not_found: 404, not_approved: 409, refused: 400 }[out.kind]).json({ error: out.message, error_class: 'CloseRefused' });
  } catch (err) { fail(res, err, 'board_request_close_failed'); }
});

export default router;
