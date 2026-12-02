/**
 * The Basecamp home for one gov contract (CC-20261201-4x3a, T007, 2026-12-02).
 *
 * Ali: "the first click opens one tab and creates the contract's own list in the internship project, assigned to the
 * intern(s), Sharath and Ali". So the first open of a contract on the Tab Board finds or creates the list
 * "Gov: <contract>" (services/ops/internRequestTickets.createContractList) and opens ONE to-do in it, "Proposal: <title>",
 * assigned to the interns on the contract + the gov team (govTeam.ts: Ali, Ram, Kes, the gov lead) + Ali (final sign-off) +
 * whoever clicked, all following, due on the contract's close date. ticketSync posts the contract's events to that to-do.
 *
 * Visibility: interns follow this to-do, so it never carries pricing, approvals or amounts. The body says so.
 *
 * Idempotency, in order: (1) the stored row (board_tickets, subject 'gov'); (2) a to-do already in the contract's list
 * carrying "Gov project id: <id>" (a run whose store write failed after Basecamp opened it), adopted; (3) open one.
 * Concurrent clicks in one process share the work (inflight map); across processes the store's UNIQUE keeps the first.
 *
 * Failure: Basecamp failing to find/create the list or the to-do is `failed` (logged `gov_ticket_open_failed`), nothing is
 * stored, and the next click retries. A store failure after Basecamp opened it propagates (route: 500); the retry adopts
 * that to-do by its marker. No retries here: the board button is the retry.
 */
import type { GovContractLine } from './boardGovService';
import type { BoardIdentity } from './boardIdentity';
import type { NewTicket, StoredTicket } from './ticketStore';
import type { OpenedTicket, TicketInput } from '../ops/internRequestTickets';
import { todoIdFromUrl, type TicketOutcome } from './requestTicket';

import { DEFAULT_GOV_LEAD, govLeadEmail, govTeamEmails } from './govTeam';

export { DEFAULT_GOV_LEAD, govLeadEmail };
export const FINAL_SIGNOFF = 'ali@colaberry.com';

const esc = (s: string): string => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const norm = (e: string): string => e.trim().toLowerCase();


/** Pure. The marker that ties a to-do to its contract (idempotency). */
export function govMarker(projectId: string): string { return `Gov project id: ${projectId}`; }

export function govTodoTitle(line: Pick<GovContractLine, 'title'>): string { return `Proposal: ${line.title}`.slice(0, 250); }

/**
 * Pure. Interns (by email), the gov team (v1.40.0: Ali, Ram, Kes and the gov lead share ONE list, so every perspective meets
 * there; a single email is still accepted), Ali, the clicker; each once, lower-case.
 */
export function govAssignees(line: Pick<GovContractLine, 'interns'>, actorEmail: string, team: string | readonly string[]): string[] {
  const emails = [...line.interns.map((i) => i.email ?? ''), ...(typeof team === 'string' ? [team] : team), FINAL_SIGNOFF, actorEmail].map(norm).filter(Boolean);
  return [...new Set(emails)];
}

/** Pure. The contract's close date when it is today or later (a past date would land the to-do overdue on day one). */
export function govDueOn(line: Pick<GovContractLine, 'closeDate'>, now: Date): string | undefined {
  const d = line.closeDate?.slice(0, 10);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= now.toISOString().slice(0, 10) ? d : undefined;
}

/** Pure. The to-do body: the scope line first, the contract, how the list works, then the marker. */
export function govTicketHtml(line: GovContractLine, projectId: string): string {
  const interns = line.interns.map((i) => i.name).join(', ') || 'none assigned yet';
  return [
    `<p><strong>This list is ONLY for the proposal for "${esc(line.title)}".</strong> Anything else, even related work on another bid, gets its own request.</p>`,
    `<p>Agency: ${esc(line.agency ?? 'unknown')}<br>Due: ${esc(line.closeDate?.slice(0, 10) ?? 'no date on record')}<br>Stage: ${esc(line.stage)}<br>Interns: ${esc(interns)}</p>`,
    '<p><strong>How this works</strong></p><ul>',
    '<li>The work happens on the Tab Board: open the contract there to see its Brief (stage, who it is waiting on, next steps, days left).</li>',
    '<li>What happens on the contract (stage changes, needs answered, 5 days to the due date) is posted here every 15 minutes.</li>',
    '<li>Pricing and approvals are never posted here; they stay with Ali and Kes.</li>',
    '<li>When every proposal document passes, submit the proposal to Ali for final sign-off.</li>',
    '</ul>',
    `<p>${esc(govMarker(projectId))}</p>`,
  ].join('');
}

export interface GovTicketDeps {
  stored: (projectId: string) => Promise<StoredTicket | null>;
  line: (projectId: string) => Promise<GovContractLine | null>;
  createList: (title: string) => Promise<{ listId: number; name: string }>;
  findExisting: (listId: number, marker: string) => Promise<string | null>;
  open: (listId: number, input: TicketInput) => Promise<OpenedTicket>;
  save: (t: NewTicket) => Promise<StoredTicket>;
  bucket: () => string;
  /** The gov team, or (older callers/tests) one lead email. */
  lead: () => string | readonly string[];
  now?: () => Date;
}

/** The flow with its I/O injected (see the header for the order). */
export async function ensureGovTicketWith(projectId: string, actorEmail: string, deps: GovTicketDeps): Promise<TicketOutcome> {
  const stored = await deps.stored(projectId);
  if (stored) return { kind: 'exists', url: stored.url, follower: null, missing: [] };
  const line = await deps.line(projectId);
  if (!line) return { kind: 'not_found', message: 'No such live gov contract.' };
  const base = { subjectType: 'gov' as const, subjectId: projectId, kind: 'gov', bucket: deps.bucket(), createdBy: actorEmail };
  const noEmail = line.interns.filter((i) => !i.email).map((i) => `${i.name} (no email on record)`);
  // Only Basecamp is inside the try: a store failure below propagates (500), never reported as Basecamp's.
  let adopted: { url: string; todoId: string; listId: string } | null = null;
  let made: OpenedTicket | null = null;
  try {
    const list = await deps.createList(line.title);
    const existing = await deps.findExisting(list.listId, govMarker(projectId));
    const existingTodo = existing ? todoIdFromUrl(existing) : null;
    if (existing && existingTodo) adopted = { url: existing, todoId: existingTodo, listId: String(list.listId) };
    else {
      const assignees = govAssignees(line, actorEmail, deps.lead());
      made = await deps.open(list.listId, { title: govTodoTitle(line), description: govTicketHtml(line, projectId),
        requesterEmail: line.interns.find((i) => i.email)?.email, assigneeEmails: assignees, followerEmails: assignees,
        dueOn: govDueOn(line, deps.now ? deps.now() : new Date()) });
    }
  } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'gov_ticket_open_failed',
      error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { project: projectId } }));
    return { kind: 'failed', message: 'Basecamp did not open the contract list. Try again in a minute.' };
  }
  if (adopted) {
    const saved = await deps.save({ ...base, ...adopted });
    return { kind: 'exists', url: saved.url, follower: null, missing: [] };
  }
  const opened = made!;
  const saved = await deps.save({ ...base, todoId: opened.todoId, listId: opened.listId, url: opened.url });
  return { kind: 'opened', url: saved.url, follower: opened.follower, missing: [...opened.missing, ...noEmail] };
}

/** Production I/O for an approver (who sees interns' emails). Dynamic imports so the route tests can mock each piece. */
export async function defaultGovDeps(who: BoardIdentity): Promise<GovTicketDeps> {
  const ops = await import('../ops/internRequestTickets');
  const store = await import('./ticketStore');
  const { govContractsFor } = await import('./boardGovService');
  return {
    stored: (id) => store.getTicket('gov', id),
    line: async (id) => (await govContractsFor(who)).contracts.find((c) => c.deliveryProjectId === id) ?? null,
    createList: (title) => ops.createContractList(title),
    findExisting: (listId, marker) => ops.findTodoIn(listId, marker),
    open: (listId, input) => ops.openTicketIn(listId, input),
    save: (t) => store.saveTicket(t),
    bucket: () => ops.ticketBucket(),
    lead: govTeamEmails,
  };
}

const inflight = new Map<string, Promise<TicketOutcome>>();

/** The contract's list + to-do: stored, adopted, or opened now. Concurrent calls for one contract share the work. */
export async function ensureGovTicket(who: BoardIdentity, projectId: string): Promise<TicketOutcome> {
  const running = inflight.get(projectId);
  if (running) return running;
  const p = (async () => ensureGovTicketWith(projectId, who.email, await defaultGovDeps(who)))();
  inflight.set(projectId, p);
  try {
    const out = await p;
    // 2026-12-02 (Ali): the Brief goes on the ticket as soon as it exists (once: keyed brief:initial). Never blocks or fails this call.
    if (out.kind === 'opened' || out.kind === 'exists') {
      const { postInitialBriefSoon } = await import('./boardBriefTicket');
      postInitialBriefSoon('gov', projectId, who.email);
    }
    return out;
  } finally { inflight.delete(projectId); }
}
