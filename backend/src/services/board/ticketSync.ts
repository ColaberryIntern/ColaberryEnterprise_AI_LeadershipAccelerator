/**
 * The board ticket sync job (CC-20261201-4x3a, T008, 2026-12-02). Ali: "Everything, every 15 min".
 *
 * Every 15 minutes (scheduling/boardTicketSyncCrons.ts, agent `BoardTicketSync`, pausable from Admin > Agents with no deploy):
 * for each stored ticket (board_tickets), build its events (ticketSyncEvents, pure) and post each NEW key once, in order.
 *
 * Exactly once: before posting, the event key is CLAIMED (board_ticket_events, INSERT ... ON CONFLICT DO NOTHING); only the
 * claimer posts. A failed post RELEASES the key and stops that ticket for this run, so order is kept and the next run is the
 * retry. A rerun with nothing new posts nothing. A decline posts one note and then completes the to-do (Ali exempted that
 * completion from the 2-PDF rule); the completion is its own key, so a failed completion is retried without a second note.
 *
 * Bounded: at most MAX_POSTS_PER_TICKET posts per ticket per run, so a busy ticket cannot flood its followers in one go.
 *
 * Failure: one ticket failing (snapshot read, post, completion) is logged as `board_ticket_sync_failed` with its
 * error_class and the run continues with the next ticket. No retries inside a run. A subject that no longer exists (a
 * deleted request, a contract no longer live) is skipped and counted, never an error.
 *
 * Owner (CC-20261212-knae): an approved change request's `owner` event first assigns the to-do to the approver, due in
 * three working days, with the requester kept as a co-assignee, then posts who owns it. A completed to-do keeps the key and
 * gets nothing. An owner who is not in the project gets ONE note saying so (key kept, never retried).
 * Once the to-do is completed (then, or any later run), `owner:closed` is recorded silently, so the Tab Board stops showing
 * an owner and a due date for finished work (CC-20261212-knae follow-up). Until then it costs one to-do read per run.
 *
 * Follower (CC-20261215-f7qn): before its events, a request ticket makes sure its requester really follows it, including one
 * who joined the Basecamp project after the ticket opened (ticketFollower.ts). A follower failure never stops the events.
 *
 * Comments (ticket 10604723940 follow-up): before its events, a request ticket's new Basecamp comments are read back into the
 * request (ticketComments.ts). What this job posts is noted as `own:<comment id>` so it is never read back.
 *
 * Not handled (known, accepted): a Basecamp POST that times out AFTER Basecamp created the comment is released and posted
 * again next run (one duplicate comment, never a lost one); a process killed between claim and post loses that one event
 * (the key stays claimed); a stage that returns to an earlier value is not announced again (key `stage:<stage>`); a to-do
 * deleted by hand in Basecamp (each post 404s and is logged every run until the row is removed from board_tickets);
 * comments are never edited or deleted once posted.
 */
import type { StoredTicket } from './ticketStore';
import { ensureRequesterFollows, type FollowerDeps } from './ticketFollower';
import { ownKey, readTicketComments, type CommentDeps } from './ticketComments';
import { govEvents, requestEvents, type GovSnapshot, type RequestSnapshot, type SyncEvent } from './ticketSyncEvents';

export const MAX_POSTS_PER_TICKET = 10;

export interface SyncDeps {
  tickets: () => Promise<StoredTicket[]>;
  requestSnapshot: (id: string) => Promise<RequestSnapshot | null>;
  govSnapshot: (projectId: string) => Promise<GovSnapshot | null>;
  nameOf: (ids: string[]) => Promise<(id: string) => string>;
  isPricing: (n: { key: string; ask: string }) => boolean;
  posted: (ticketId: string) => Promise<Set<string>>;
  claim: (ticketId: string, key: string) => Promise<boolean>;
  release: (ticketId: string, key: string) => Promise<void>;
  /** Posts a comment and returns its id, when Basecamp gave one. */
  post: (todoId: string, html: string) => Promise<string | void>;
  complete: (todoId: string) => Promise<void>;
  /**
   * CC-20261212-knae: make one person the to-do's owner with a due date (requeue-safe, see internRequestTickets.assignTodo).
   * 'completed': the to-do is done, so the event's post is skipped. Absent: an owner event fails its ticket (logged).
   */
  assign?: (todoId: string, ownerEmail: string, dueOn: string, followerEmail: string | null) => Promise<'assigned' | 'completed'>;
  /** Whether the to-do is completed (Basecamp `completed`). Absent: `owner:closed` is never recorded. */
  isCompleted?: (todoId: string) => Promise<boolean>;
  /** MK3.1: a marketplace ticket's status sync (marketplaceSyncIo.syncTicketForJob). Returns how many writes it made. */
  marketplace?: (t: StoredTicket) => Promise<number>;
  /** CC-20261215-f7qn: the requester and how to make them a follower (ticketFollower.ts). Absent: followers are not checked. */
  follower?: Pick<FollowerDeps, 'requesterOf' | 'follow'>;
  /** How to read a ticket's comments back (ticketComments.ts). Absent: comments are not read. */
  comments?: Omit<CommentDeps, 'claim' | 'release'>;
}

export interface SyncResult { tickets: number; posted: number; skipped: number; failed: number }

async function eventsFor(t: StoredTicket, deps: SyncDeps, done: Set<string>): Promise<SyncEvent[] | null> {
  // Marketplace tickets never reach here (syncTicket hands them to deps.marketplace); never read one as an intern request.
  if (t.subjectType === 'marketplace') return null;
  if (t.subjectType === 'gov') {
    const g = await deps.govSnapshot(t.subjectId);
    return g ? govEvents(g, t.createdAt, [...done].some((k) => k.startsWith('stage:')), deps.isPricing) : null;
  }
  const r = await deps.requestSnapshot(t.subjectId);
  if (!r) return null;
  const ids = [...r.decisions.map((d) => d.by), ...r.messages.map((m) => m.author), r.decidedBy ?? '', r.requestedBy ?? ''].filter(Boolean);
  return requestEvents(r, t.createdAt, await deps.nameOf(ids));
}

/** Post, then note the comment as ours. A failed note is logged, never thrown: throwing would release the event and post it twice. */
async function postOwn(t: StoredTicket, html: string, deps: SyncDeps): Promise<void> {
  const id = await deps.post(t.todoId, html);
  if (!id || t.subjectType !== 'request') return;
  try { await deps.claim(t.id, ownKey(id)); } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_ticket_own_comment_not_noted', error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { ticket: t.id } }));
  }
}

/** One ticket: post its new events in order. Returns how many were posted; throws on the first failure (key released). */
export async function syncTicket(t: StoredTicket, deps: SyncDeps): Promise<number | null> {
  // MK3.1: a marketplace ticket keeps its list in step with the opportunity's status (its own keys and close gate).
  if (t.subjectType === 'marketplace') return deps.marketplace ? deps.marketplace(t) : null;
  const done = await deps.posted(t.id);
  if (t.subjectType === 'request' && deps.comments) await readTicketComments(t, done, { ...deps.comments, claim: deps.claim, release: deps.release });
  const events = await eventsFor(t, deps, done);
  if (!events) return null;
  let posted = t.subjectType === 'request' && deps.follower
    ? await ensureRequesterFollows(t, done, { ...deps.follower, nameOf: deps.nameOf, claim: deps.claim, release: deps.release, post: (_todo, html) => postOwn(t, html, deps) })
    : 0;
  for (const e of events) {
    const keys = e.complete ? [e.key, `${e.key}:complete`] : [e.key];
    for (const key of keys) {
      if (done.has(key)) continue;
      if (posted >= MAX_POSTS_PER_TICKET) return posted;
      // A marker recorded only once the to-do is finished (`owner:closed`). Read BEFORE claiming, so an open to-do leaves
      // no key behind and is simply checked again next run. A failed read throws with nothing to release.
      if (e.whenCompleted && !(deps.isCompleted && await deps.isCompleted(t.todoId))) continue;
      if (!(await deps.claim(t.id, key))) continue; // another run took it
      try {
        if (key.endsWith(':complete')) await deps.complete(t.todoId);
        else if (e.assign) {
          // Assign BEFORE the post: a ticket must never announce an owner it does not have. A failure in either releases
          // the key, and the retry re-sends the same assignment (same end state) before posting.
          if (!deps.assign) throw new Error('The sync has no Basecamp assigner, so an owner cannot be named.');
          let state: 'assigned' | 'completed' | 'unassignable';
          try {
            state = await deps.assign(t.todoId, e.assign.email, e.assign.dueOn, e.assign.followerEmail);
          } catch (err) {
            // Bounded: an owner outside the project will still be outside it in 15 minutes, so this is said ONCE on the
            // ticket (key kept) rather than retried every run. Any other error is transient and rethrown (key released).
            if ((err as Error)?.name !== 'OwnerNotInProjectError') throw err;
            state = 'unassignable';
          }
          const html = state === 'assigned' ? e.html : state === 'unassignable' ? e.assign.unassignableHtml : null;
          if (html) { await postOwn(t, html, deps); posted++; }
        } else if (e.html) { await postOwn(t, e.html, deps); posted++; }
      } catch (err) {
        await deps.release(t.id, key);
        throw err;
      }
    }
  }
  return posted;
}

/** The whole run. One ticket failing never stops the others. */
export async function runTicketSyncWith(deps: SyncDeps): Promise<SyncResult> {
  const out: SyncResult = { tickets: 0, posted: 0, skipped: 0, failed: 0 };
  for (const t of await deps.tickets()) {
    out.tickets++;
    try {
      const n = await syncTicket(t, deps);
      if (n === null) out.skipped++; else out.posted += n;
    } catch (err) {
      out.failed++;
      console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_ticket_sync_failed',
        error_class: (err as Error)?.constructor?.name ?? 'UnknownError', context: { ticket: t.id, subject_type: t.subjectType, subject: t.subjectId } }));
    }
  }
  console.log(JSON.stringify({ level: 'info', service: 'backend', event: 'board_ticket_sync_run', outcome: out.failed ? 'partial' : 'success', context: out }));
  return out;
}

/** Production entry point (the cron). */
export async function runTicketSync(): Promise<SyncResult> {
  const { syncDeps } = await import('./ticketSyncIo');
  return runTicketSyncWith(await syncDeps());
}
