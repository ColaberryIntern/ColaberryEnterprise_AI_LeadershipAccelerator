/**
 * Production I/O for the board ticket sync job (ticketSync.ts). Kept apart so the runner and the event rules stay pure and
 * testable. Every read is one small query per ticket; Basecamp writes go through services/ops/internRequestTickets.
 */
import type { SyncDeps } from './ticketSync';
import type { AnsweredNeed, DecisionLike, GovSnapshot, MessageLike, RequestSnapshot } from './ticketSyncEvents';
import type { BoardIdentity } from './boardIdentity';
import { FINAL_SIGNOFF } from './govTicket';

const iso = (d: unknown): string => (d instanceof Date ? d.toISOString() : new Date(String(d)).toISOString());

/** The identity the job reads gov contracts as: the final sign-off approver, scope all ('program' = every contract; the job is internal). */
const SYNC_READER: BoardIdentity = { email: FINAL_SIGNOFF, name: 'Board ticket sync', known: true, isApprover: true,
  sections: ['gov_contracts', 'program'], govMember: false, govProjects: [], agentDomains: [] };

async function requestSnapshot(id: string): Promise<RequestSnapshot | null> {
  const { default: ChangeRequest } = await import('../../models/AgentDomainChangeRequest');
  const row = await ChangeRequest.findByPk(id);
  if (!row) return null;
  const r = row.get({ plain: true }) as unknown as { id: string; kind: string; status: string; approved_by_identity: string | null;
    approved_at: Date | null; declined_reason: string | null; requested_by_identity: string };
  const { default: Decision } = await import('../../models/AgentDomainToolRequestDecision');
  const decisions: DecisionLike[] = (await Decision.findAll({ where: { change_request_id: id }, order: [['decided_at', 'ASC']] }))
    .map((d) => ({ id: String(d.id), verb: String(d.verb), by: String(d.decided_by_identity), at: iso(d.decided_at),
      reason: d.reason ?? null, missingField: d.missing_field ?? null, assignedTool: d.assigned_tool_name ?? null }));
  const { listMessages } = await import('../agentDomain/toolRequestConversationService');
  const messages: MessageLike[] = (await listMessages(id)).map((m) => ({ id: String(m.id), author: m.author_identity, body: m.body, at: iso(m.posted_at) }));
  const kind = r.kind === 'tool' ? 'tool' : 'change';
  let scaffoldHtml: string | null = null;
  if (kind === 'tool' && r.status === 'approved') {
    const handoff = await import('../agentDomain/toolBuildHandoff');
    const { buildToolScaffold } = await import('../agentDomain/toolScaffold');
    const io = handoff.requestDeps();
    const [req, source] = await Promise.all([io.loadRequest(id), io.loadDetail(id)]);
    if (req && source) {
      const scaffold = buildToolScaffold(source);
      scaffoldHtml = handoff.handoffTicketHtml(req, source, scaffold, handoff.handoffPrompt(req, source, scaffold));
    }
  }
  return { id, kind, status: r.status, decidedBy: r.approved_by_identity, decidedAt: r.approved_at ? iso(r.approved_at) : null,
    declinedReason: r.declined_reason, decisions, messages, scaffoldHtml, requestedBy: r.requested_by_identity };
}

async function govSnapshot(projectId: string, lines: Promise<Map<string, import('./boardGovService').GovContractLine>>): Promise<GovSnapshot | null> {
  const line = (await lines).get(projectId);
  if (!line) return null;
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  const rows = await sequelize.query<{ need_key: string; question: string; ask: string | null; kind: string | null; resolved_at: Date }>(
    `SELECT need_key, question, need->>'ask' AS ask, need->>'kind' AS kind, resolved_at FROM gov_proposal_document_gaps
      WHERE delivery_project_id = :p AND resolution = 'answered' AND need_key IS NOT NULL AND resolved_at IS NOT NULL
      ORDER BY resolved_at ASC`, { replacements: { p: projectId }, type: QueryTypes.SELECT });
  const answered: AnsweredNeed[] = rows.map((r) => ({ key: r.need_key, question: r.question, ask: r.ask, kind: r.kind, at: iso(r.resolved_at) }));
  const { buildGovBrief } = await import('./boardGovBrief');
  const stageLabel = buildGovBrief({ line, allNeeds: [], visibleNeeds: [], isPricing: () => false, readiness: null, stories: null, ticketUrl: null }).stageLabel;
  return { stage: line.stage, stageLabel, daysLeft: line.daysLeft, closeDate: line.closeDate, answered };
}

class CommentReadsPausedError extends Error {}

/** The production deps for one run. The live gov contracts are read once per run, on first use. */
export async function syncDeps(): Promise<SyncDeps> {
  const store = await import('./ticketStore');
  const ops = await import('../ops/internRequestTickets');
  const { isPricingNeed } = await import('../factory/proposal/aggregateNeeds');
  let lines: Promise<Map<string, import('./boardGovService').GovContractLine>> | null = null;
  // The project's people, read at most once per run and only when some requester still needs checking.
  const { configuredApprovers } = await import('../agentDomain/approverConfiguration');
  const approvers = new Set(configuredApprovers().map((e) => e.trim().toLowerCase()));
  let readFailures = 0;
  const requesterOf = async (id: string) => {
    const { default: ChangeRequest } = await import('../../models/AgentDomainChangeRequest');
    return (await ChangeRequest.findByPk(id, { attributes: ['requested_by_identity'] }))?.requested_by_identity ?? null;
  };
  let people: ReturnType<typeof ops.projectPeople> | null = null;
  const liveLines = () => (lines ??= (async () => {
    const { govContractsFor } = await import('./boardGovService');
    const { contracts } = await govContractsFor(SYNC_READER);
    return new Map(contracts.filter((c) => c.deliveryProjectId).map((c) => [c.deliveryProjectId!, c]));
  })());
  return {
    tickets: () => store.listTickets(),
    requestSnapshot,
    govSnapshot: (id) => govSnapshot(id, liveLines()),
    nameOf: async (ids) => {
      const { requesterNames } = await import('./boardPeople');
      const names = await requesterNames(ids);
      return (id: string) => names(id) || id;
    },
    // `as never`: isPricingNeed takes a full HumanNeed but reads only `key` and `ask`, which this shape carries.
    isPricing: (n) => isPricingNeed(n as never),
    posted: (ticketId) => store.postedKeys(ticketId),
    claim: (ticketId, key) => store.claimEvent(ticketId, key),
    release: (ticketId, key) => store.releaseEvent(ticketId, key),
    // MK3.1: marketplace lists are kept in step with the opportunity's status (two-PDF gate closes only).
    marketplace: async (t) => (await import('../marketplace/marketplaceSyncIo')).syncTicketForJob(t),
    post: async (todoId, html) => (await ops.postComment(todoId, html)).id,
    complete: (todoId) => ops.completeTodo(todoId),
    assign: (todoId, ownerEmail, dueOn, followerEmail) => ops.assignTodo(todoId, ownerEmail, dueOn, followerEmail ?? undefined),
    isCompleted: (todoId) => ops.isTodoCompleted(todoId),
    comments: {
      requesterOf,
      isApprover: (email) => approvers.has(email.trim().toLowerCase()),
      // Basecamp down: after 3 failed reads in a row this run stops asking, so a run never waits out a timeout per ticket.
      comments: async (todoId) => {
        if (readFailures >= 3) throw new CommentReadsPausedError('Basecamp comment reads failed 3 times in a row; skipped until the next run.');
        try { const found = await ops.listComments(todoId); readFailures = 0; return found; } catch (err) { readFailures++; throw err; }
      },
      addMessage: async (m) => {
        const { default: Message } = await import('../../models/AgentDomainToolRequestMessage');
        await Message.findOrCreate({ where: { id: m.id }, defaults: { id: m.id, change_request_id: m.requestId, author_identity: m.author, body: m.body, posted_at: new Date(m.at) } });
      },
    },
    follower: {
      requesterOf,
      follow: async (todoId, email) => ops.followTodo(todoId, email, await (people ??= ops.projectPeople())),
    },
  };
}
