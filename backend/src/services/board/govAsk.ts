import { randomUUID } from 'crypto';
import { ASSIGNED_ROLES } from './govAssigned';
import { DELIVERY_ROLES } from '../../modules/delivery/deliveryRoles';

/**
 * govAsk (GP3, CC-20261205-sch1): Ask, a question from the board to the interns on a gov contract's Basecamp to-do.
 *
 * Who may ask: an approver, the gov proposals lead (BOARD_GOV_LEAD_EMAIL), or the contract's own delivery owner / lead.
 * Everyone else on the gov team is refused (NotContractOwner). The route refuses View as before anything here runs.
 *
 * What is posted: one comment on the contract's gov ticket (board_tickets, subject 'gov'), as Ali through httpGovBcClient
 * (its identity guard refuses a token that is not Ali's: BasecampIdentityMismatch, nothing posted). The comment @mentions
 * every ASSIGNED member except the asker (a Basecamp mention = the person's attachable_sgid from the project's people);
 * a member who is not in the Basecamp project is posted without a mention and logged ('gov_ask_mention_missing').
 * The question is HTML-escaped. The comment ends with the visible marker line `ref gov-ask:<clientId>` (the house pattern
 * of govBasecamp.ts: Basecamp's rich text drops hidden content, so a hidden marker could not be found again).
 *
 * Idempotency: claimEvent(ticket, 'ask:<clientId>'). The extension makes one clientId per Ask draft and keeps it across
 * retries, so a double press or a network retry posts once ({ posted: false, reason: 'already_asked' }). A claim just won
 * posts without a lookup (GP4). A POST that TIMED OUT may have landed, so it leaves the flag row '<key>:may-have-landed'
 * and the next press of that draft searches Basecamp for the marker first: a landed one is never doubled. If writing that
 * flag fails, it is logged (gov_ask_flag_write_failed, with its error_class and a correlation id) and remembered in this
 * process (UNSURE_ASKS, at most 500), so the next press still looks. Any failure after the claim releases it, so pressing
 * again can post. Known gap: a flag write that fails AND a process restart before the next press (one duplicate possible).
 *
 * Failure: every Basecamp error propagates (the route answers 502 with its error_class); the claim is released first.
 * Not handled: a person renamed in Basecamp keeps their mention (the sgid is stable); a member with no email is skipped.
 */
export interface AskMember { email: string; role: string }
export interface AskPerson { email: string; sgid: string }
export interface AskTicket { id: string; bucket: string; todoId: string }
export interface AskBc {
  findCommentWithMarker(todoId: string, marker: string): Promise<string | null>;
  postComment(todoId: string, html: string): Promise<string>;
  projectPeople(): Promise<AskPerson[]>;
}
export interface AskDeps {
  members(projectId: string): Promise<AskMember[]>;
  ticket(projectId: string): Promise<AskTicket | null>;
  client(bucket: string): AskBc | Promise<AskBc>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  /** GP4 attempt 4: is this key's row there (board_ticket_events)? Used only for the may-have-landed flag. */
  flagged(ticketId: string, key: string): Promise<boolean>;
  log(event: string, context: Record<string, unknown>, errorClass?: string): void;
}

/** The flag a timed-out Ask leaves, so the next press of THAT draft looks for its marker before posting. */
export const landedFlag = (key: string): string => `${key}:may-have-landed`;
const isTimeout = (err: unknown): boolean => (err as { errorClass?: string })?.errorClass === 'TimeoutError';
/** GP4 attempt 5: may-have-landed flags whose row could not be written, kept in this process so the next press looks. */
const UNSURE_ASKS = new Set<string>();
export const UNSURE_ASKS_MAX = 500;
const unsureKey = (ticketId: string, flag: string): string => `${ticketId}|${flag}`;
/** Tests only. */
export function resetUnsureAsks(): void { UNSURE_ASKS.clear(); }
export interface Asker { email: string; name?: string; isApprover: boolean; isGovLead: boolean }
export type AskOutcome =
  | { posted: true; commentId: string; mentioned: number; unmentioned: number }
  | { posted: false; reason: 'already_asked' }
  | { posted: false; reason: 'not_owner' | 'no_ticket' };

/** Roles that make a person the contract's owner for Ask. */
export const OWNER_ROLES: readonly string[] = [DELIVERY_ROLES.DELIVERY_OWNER, DELIVERY_ROLES.DELIVERY_LEAD];

const norm = (e: string): string => String(e ?? '').trim().toLowerCase();
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Pure. The marker that proves this Ask draft already landed. */
export const askMarker = (clientId: string): string => `gov-ask:${clientId}`;

/** Pure. May this person ask on this contract? */
export function mayAsk(asker: Asker, members: readonly AskMember[]): boolean {
  if (asker.isApprover || asker.isGovLead) return true;
  return members.some((m) => norm(m.email) === norm(asker.email) && OWNER_ROLES.includes(m.role));
}

/** Pure. The assigned members to mention: ASSIGNED_ROLES, minus the asker, one per email. */
export function internsToMention(askerEmail: string, members: readonly AskMember[]): string[] {
  const out = new Set<string>();
  for (const m of members) {
    const e = norm(m.email);
    if (e && e !== norm(askerEmail) && ASSIGNED_ROLES.includes(m.role)) out.add(e);
  }
  return [...out];
}

/** Pure. Who asked, for the comment: the display name, else the email's local part. */
export function askerName(asker: Pick<Asker, 'email' | 'name'>): string {
  const n = String(asker.name ?? '').trim();
  return (n || String(asker.email ?? '').split('@')[0] || 'Someone').slice(0, 120);
}

/**
 * Pure. The comment: mentions, who asked (GP3a: the post goes out on Ali's token, so it says whose question it is), the
 * escaped question (line breaks kept), the marker line.
 */
export function askHtml(question: string, sgids: readonly string[], clientId: string, from = 'Someone'): string {
  const mentions = sgids.map((s) => `<bc-attachment sgid="${esc(s)}" content-type="application/vnd.basecamp.mention"></bc-attachment>`).join(' ');
  const body = esc(question.trim()).replace(/\r?\n/g, '<br>');
  return `<div>${mentions ? `${mentions} ` : ''}<strong>Question from ${esc(from)} (via the board):</strong> ${body}</div><p><em>ref ${esc(askMarker(clientId))}</em></p>`;
}

export async function postAsk(projectId: string, asker: Asker, input: { question: string; clientId: string }, deps: AskDeps): Promise<AskOutcome> {
  const members = await deps.members(projectId);
  if (!mayAsk(asker, members)) return { posted: false, reason: 'not_owner' };
  const ticket = await deps.ticket(projectId);
  if (!ticket) return { posted: false, reason: 'no_ticket' };
  const key = `ask:${input.clientId}`;
  if (!(await deps.claim(ticket.id, key))) return { posted: false, reason: 'already_asked' };
  // GP4 attempt 4: a claim just won means nothing with this key was posted, so there is nothing to look for, UNLESS an
  // earlier press of this same draft timed out (it may have landed): that press left a flag, and only then do we look.
  const flag = landedFlag(key), memo = unsureKey(ticket.id, flag);
  try {
    const bc = await deps.client(ticket.bucket);
    if (UNSURE_ASKS.has(memo) || await deps.flagged(ticket.id, flag)) {
      if (await bc.findCommentWithMarker(ticket.todoId, askMarker(input.clientId))) { UNSURE_ASKS.delete(memo); return { posted: false, reason: 'already_asked' }; }
    }
    const wanted = internsToMention(asker.email, members);
    const people = wanted.length ? await bc.projectPeople() : [];
    const sgidOf = new Map(people.map((p) => [norm(p.email), p.sgid]));
    const sgids: string[] = [];
    let unmentioned = 0;
    for (const e of wanted) {
      const s = sgidOf.get(e);
      if (s) { sgids.push(s); continue; }
      unmentioned++;
      deps.log('gov_ask_mention_missing', { project: projectId, bucket: ticket.bucket }, 'MentionNotInProject');
    }
    const commentId = await bc.postComment(ticket.todoId, askHtml(input.question, sgids, input.clientId, askerName(asker)));
    UNSURE_ASKS.delete(memo);
    return { posted: true, commentId, mentioned: sgids.length, unmentioned };
  } catch (err) {
    if (isTimeout(err)) { // it may have landed: remember, so the next press of this draft looks first
      try { await deps.claim(ticket.id, flag); } catch (e) {
        if (UNSURE_ASKS.size >= UNSURE_ASKS_MAX) UNSURE_ASKS.delete(UNSURE_ASKS.values().next().value as string);
        UNSURE_ASKS.add(memo);
        deps.log('gov_ask_flag_write_failed', { correlation_id: randomUUID(), project: projectId, ticket: ticket.id, key },
          (e as { name?: string })?.name && (e as Error).name !== 'Error' ? (e as Error).name : 'FlagWriteFailed');
      }
    }
    await deps.release(ticket.id, key);
    throw err;
  }
}

/** The production wiring: membership SQL, the stored gov ticket, httpGovBcClient (as Ali), the board_ticket_events claim. */
export function defaultAskDeps(): AskDeps {
  return {
    async members(projectId) {
      const { sequelize } = await import('../../config/database');
      const { QueryTypes } = await import('sequelize');
      const rows = (await sequelize.query(`SELECT i.primary_email AS email, m.delivery_role AS role
          FROM delivery_project_members m JOIN platform_identities i ON i.id = m.platform_identity_id
          WHERE m.delivery_project_id = :projectId AND m.status = 'active' AND m.revoked_at IS NULL LIMIT 100`,
      { replacements: { projectId }, type: QueryTypes.SELECT })) as Array<{ email: string | null; role: string }>;
      return rows.filter((r) => r.email).map((r) => ({ email: String(r.email), role: String(r.role) }));
    },
    async ticket(projectId) {
      const { getTicket } = await import('./ticketStore');
      const t = await getTicket('gov', projectId);
      return t ? { id: t.id, bucket: t.bucket, todoId: t.todoId } : null;
    },
    client: async (bucket) => (await import('../factory/govBasecampClient')).httpGovBcClient(bucket),
    claim: async (t, k) => (await import('./ticketStore')).claimEvent(t, k),
    release: async (t, k) => (await import('./ticketStore')).releaseEvent(t, k),
    flagged: async (t, k) => (await (await import('./ticketStore')).postedKeys(t)).has(k),
    log(event, context, errorClass) {
      // eslint-disable-next-line no-console
      const { correlation_id: cid, ...rest } = context as Record<string, unknown> & { correlation_id?: string };
      console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event,
        ...(cid ? { correlation_id: cid } : {}), outcome: 'partial', error_class: errorClass, context: rest }));
    },
  };
}
