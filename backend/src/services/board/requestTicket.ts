/**
 * ONE Basecamp ticket per intern request, opened the FIRST time Ali or Kes opens the request on the Tab Board, whatever its
 * status (CC-20261201-4x3a; Ali, 2026-12-02: "when I click on an intern request, not only does it open up a tab, but it also
 * creates a bc ticket, assigns to the interns and myself (or kes if it's him accepting)").
 *
 *   where     the internship project's "Intern Requests" list, Tools / Change Requests groups (services/ops/internRequestTickets)
 *   who       assigned to the intern who asked + the approver who opened it; the intern follows it
 *   what      a scope line first ("This ticket is ONLY for <request> ..."), the request as filed, the thread, the work rules
 *   link      stored in board_tickets (services/board/ticketStore) and shown as `ticketUrl` on the queue, the all-requests
 *             list and the request tracker. It is NOT posted as a thread message: a team-authored message would flip the
 *             request to "waiting on the intern" (stageOf, team_wrote_last) when nothing was asked of them.
 *   events    decisions, replies, resubmits, the build scaffold on approval and the decline note are posted later by the
 *             sync job (services/board/ticketSync), each once. An approved CHANGE request also gets ONE owner (the approver):
 *             the sync re-assigns the to-do to them alone, due in 3 working days, the intern still following
 *             (CC-20261212-knae, services/board/requestOwner).
 *
 * Idempotency, in order: (1) the stored ticket; (2) a ticket opened before the store existed, found in Basecamp by the
 * request id in its description (PR #4633's tickets and the Enterprise build handoff's), adopted into the store; (3) open a
 * new one. Concurrent opens of the same request in this process share one promise, and the store keeps the first row.
 *
 * Failure: a Basecamp error opening the to-do is `failed` (route: 502) and nothing is stored, so the next click retries.
 * A store write that fails after Basecamp opened the to-do throws (route: 500); the next click finds that to-do by its
 * request id (step 2) and adopts it, so no second ticket is opened.
 */
import type { NewTicket, StoredTicket } from './ticketStore';
import type { OpenedTicket, TicketInput } from '../ops/internRequestTickets';
import { scopeLine, statusWords, toolTicketHtml, toolTicketTitle, type ToolDetailLike } from './toolRequestTicket';

export type TicketKind = 'tool' | 'change';

export interface ChangeRequestLike { id: string; kind: string; title: string; domain_key: string; status: string; description: string | null; requested_by_identity: string }
export interface MessageLike { author: string; body: string; at: string }

export type TicketOutcome =
  | { kind: 'opened' | 'exists'; url: string; follower: boolean | null; missing: string[] }
  | { kind: 'not_found' | 'wrong_kind' | 'failed'; message: string };

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const APP_URL = (): string => process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai';

/** Pure. The instructions on every ticket, for the Claude tab that works it. */
export function workRules(kind: TicketKind): string[] {
  return [
    'This ticket is worked from the Tab Board: its Claude tab is responsible for finishing it and posting here.',
    'Post a comment at each milestone in plain words the intern can follow: what changed, what is next, and when it will be ready.',
    'Before completing it, attach two visual PDFs (what was built, and proof it works) and a closing comment. A declined request is the one exception: it gets one note and is completed.',
    kind === 'tool'
      ? 'Done is not "approved" and not "merged": it is /api/admin/tools reporting usable: true for the agent that asked.'
      : 'Done is the change being live and checked, not merged. Ask Ali before merging or deploying.',
  ];
}

/** Pure. A change request's Claude Code prompt. */
export function changePrompt(r: ChangeRequestLike, requesterName: string): string {
  return [
    `Make the change request "${r.title}" for agent domain ${r.domain_key} once it is approved.`,
    '',
    `What ${requesterName || 'the intern'} asked for:`,
    `  ${(r.description || '').trim() || '(only the title was filed: read the thread below, and ask the intern on this ticket if it is still unclear)'}`,
    '',
    'Work it in this repository under CLAUDE.md. Read the thread on this ticket first; then plan, build, test, and post progress here.',
    ...workRules('change'),
    '',
    `Change request id: ${r.id}`,
  ].join('\n');
}

/** Pure. A change request ticket's body. Carries the request id in plain text, which is what findTicket searches. */
export function changeTicketHtml(r: ChangeRequestLike, requesterName: string, thread: MessageLike[]): string {
  const who = esc(requesterName || r.requested_by_identity);
  const msgs = thread.length
    ? thread.map((m) => `<li><strong>${esc(m.author)}</strong> (${esc(m.at.slice(0, 10))}): ${esc(m.body)}</li>`).join('')
    : '<li>No messages yet.</li>';
  return [
    `<div><strong>${esc(scopeLine(`the change request "${r.title}"`))}</strong></div>`,
    `<div><br>${who} asked for this change. It is ${esc(statusWords(r.status))} (<a href="${APP_URL()}/admin/change-requests">Enterprise change requests</a>). ${who} follows this ticket, so every update posted here reaches them.</div>`,
    `<div><br><strong>Domain:</strong> ${esc(r.domain_key)}</div>`,
    `<div><br><strong>What they asked:</strong></div><pre>${esc((r.description || '').trim() || '(only the title was filed)')}</pre>`,
    `<div><br><strong>Thread so far:</strong></div><ul>${msgs}</ul>`,
    `<div><br><strong>Paste this into Claude Code once it is approved:</strong></div><pre>${esc(changePrompt(r, requesterName))}</pre>`,
    `<div><br>Change request id: ${esc(r.id)}</div>`,
  ].join('');
}

export function changeTicketTitle(r: ChangeRequestLike): string {
  return `Change request: ${r.title} (${r.domain_key})`.slice(0, 250);
}

/** Pure: a Basecamp to-do id from its app url (.../todos/<id>), or null. */
export function todoIdFromUrl(url: string): string | null {
  return /\/todos\/(\d+)/.exec(url)?.[1] ?? null;
}

export interface LoadedRequest { r: ChangeRequestLike; detail: ToolDetailLike | null; thread: MessageLike[]; requesterName: string }

export interface EnsureDeps {
  stored: (id: string) => Promise<StoredTicket | null>;
  load: (id: string) => Promise<LoadedRequest | null>;
  findLegacy: (kind: TicketKind, id: string) => Promise<string | null>;
  open: (kind: TicketKind, input: TicketInput) => Promise<OpenedTicket>;
  save: (t: NewTicket) => Promise<StoredTicket>;
  bucket: () => string;
  /** Adds these people as assignees of an existing to-do when they are not on it yet (2026-12-13). Optional: absent = no top-up. */
  assign?: (bucket: string, todoId: string, emails: string[]) => Promise<{ added: number[]; missing: string[] }>;
}

/** Pure. The ticket's title and body for a loaded request. */
export function ticketContent(kind: TicketKind, req: LoadedRequest): { title: string; description: string } {
  return kind === 'tool'
    ? { title: toolTicketTitle(req.r, req.detail), description: toolTicketHtml(req.r, req.detail, req.requesterName, workRules('tool'), req.thread) }
    : { title: changeTicketTitle(req.r), description: changeTicketHtml(req.r, req.requesterName, req.thread) };
}

/** The flow with its I/O injected (see the header for the order). */
export async function ensureTicketWith(kind: TicketKind, id: string, actorEmail: string, deps: EnsureDeps): Promise<TicketOutcome> {
  const stored = await deps.stored(id);
  if (stored) return { kind: 'exists', url: stored.url, follower: null, missing: await topUp(stored.bucket, stored.todoId, id, actorEmail, deps) };
  const req = await deps.load(id);
  if (!req) return { kind: 'not_found', message: 'No such request.' };
  if ((req.r.kind === 'tool' ? 'tool' : 'change') !== kind) {
    return { kind: 'wrong_kind', message: kind === 'tool' ? 'This is a change request.' : 'This is a tool request.' };
  }
  const base = { subjectType: 'request' as const, subjectId: id, kind, bucket: deps.bucket(), createdBy: actorEmail };
  const legacy = await deps.findLegacy(kind, id);
  const legacyTodo = legacy ? todoIdFromUrl(legacy) : null;
  if (legacy && legacyTodo) {
    const saved = await deps.save({ ...base, todoId: legacyTodo, listId: null, url: legacy });
    return { kind: 'exists', url: saved.url, follower: null, missing: await topUp(saved.bucket, legacyTodo, id, actorEmail, deps, req) };
  }
  let made: OpenedTicket;
  try {
    made = await deps.open(kind, { ...ticketContent(kind, req), requesterEmail: req.r.requested_by_identity,
      assigneeEmails: [req.r.requested_by_identity, actorEmail] });
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_ticket_open_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { kind, id } }));
    return { kind: 'failed', message: 'Basecamp did not open the ticket. Try again in a minute.' };
  }
  const saved = await deps.save({ ...base, todoId: made.todoId, listId: made.listId, url: made.url });
  return { kind: 'opened', url: saved.url, follower: made.follower, missing: made.missing };
}

/**
 * Ali, 2026-12-13: "When creating AI Agent tabs, make sure you assign the BC task to me and the user so they can be included and
 * get correspondence when things are updated on the ticket." A NEW ticket is already assigned to both. An existing one (opened
 * earlier, or adopted) is topped up here: the requester and whoever opened it are added if they are missing. Best effort: a
 * failure is logged and the ticket is still returned, because the link matters more than the assignment. Returns the emails
 * that are not people in the Basecamp project (they cannot be assigned until someone adds them).
 */
async function topUp(bucket: string, todoId: string, id: string, actorEmail: string, deps: EnsureDeps, loaded?: LoadedRequest | null): Promise<string[]> {
  if (!deps.assign) return [];
  try {
    const req = loaded === undefined ? await deps.load(id) : loaded;
    const emails = [req?.r.requested_by_identity ?? '', actorEmail].filter((e) => /@/.test(e));
    if (!emails.length) return [];
    return (await deps.assign(bucket, todoId, emails)).missing;
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'request_ticket_assign_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { id, todoId } }));
    return [];
  }
}

/** Production I/O. Dynamic imports so the route tests can mock each piece. */
/** requestId (1.71.0, AB4.2): a request filed against a capability opens its ticket in that capability's group. */
export async function defaultDeps(requestId?: string): Promise<EnsureDeps> {
  const ops = await import('../ops/internRequestTickets');
  const store = await import('./ticketStore');
  return {
    stored: (id) => store.getTicket('request', id),
    load: async (id) => {
      const { default: ChangeRequest } = await import('../../models/AgentDomainChangeRequest');
      const row = await ChangeRequest.findByPk(id);
      if (!row) return null;
      const r = row.get({ plain: true }) as unknown as ChangeRequestLike;
      const { default: Detail } = await import('../../models/AgentDomainToolRequestDetail');
      const d = r.kind === 'tool' ? await Detail.findByPk(id) : null;
      const detail = d ? (d.get({ plain: true }) as unknown as ToolDetailLike) : null;
      const { listMessages } = await import('../agentDomain/toolRequestConversationService');
      const thread = (await listMessages(id)).map((m) => ({ author: m.author_identity, body: m.body, at: String(m.posted_at) }));
      const { requesterNames } = await import('./boardPeople');
      const requesterName = (await requesterNames([r.requested_by_identity]))(r.requested_by_identity) || '';
      return { r, detail, thread, requesterName };
    },
    findLegacy: (kind, id) => ops.findTicket(kind, id),
    open: async (kind, input) => {
      const { groupForRequest } = await import('./capabilityBasecamp');
      const group = requestId ? await groupForRequest(requestId) : null;
      return group != null ? ops.openTicketIn(group, input) : ops.openTicket(kind, input);
    },
    save: (t) => store.saveTicket(t),
    bucket: () => ops.ticketBucket(),
    assign: (bucket, todoId, emails) => ops.addAssignees(bucket, todoId, emails),
  };
}

const inflight = new Map<string, Promise<TicketOutcome>>();

/** The ticket for one request: stored, adopted, or opened now. Concurrent calls for one request share the work. */
export async function ensureRequestTicket(kind: TicketKind, id: string, actorEmail: string): Promise<TicketOutcome> {
  const key = `${kind}:${id}`;
  const running = inflight.get(key);
  if (running) return running;
  const p = (async () => ensureTicketWith(kind, id, actorEmail, await defaultDeps(id)))();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}
