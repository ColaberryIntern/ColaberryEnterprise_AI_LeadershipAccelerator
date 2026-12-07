/**
 * marketplaceSync - keep an opportunity's Basecamp list in step with its status (Marketplace Intake MK3.1,
 * CC-20261206-ab28; build spec section 7, "Status sync"). Ali: the Basecamp task is updated as the proposal and the
 * work get done, without anyone typing it.
 *
 * Effects (spec 7 table). opened and draft_ready are done by their own resumable flows (marketplaceTicket MK2.3,
 * draftProposal MK2.4: press Open / Draft again), so they have no effect here:
 *   submitted          note "Submitted by <who> on <date>" on to-do 3 and close it; to-do 2 closed too if still open
 *                      (a person wrote it without the drafter)
 *   interview          note on to-do 4
 *   won                note on to-do 4 and close it (the build ladder is MK3.2)
 *   lost / expired     note with the reason on to-do 4 and close it; every other open to-do closed "Closed: <lost>"
 *   delivered          note on to-do 4 (moves to the last build to-do once MK3.2 adds the ladder)
 *
 * Closing: ONLY through the two-PDF gate (closeThroughGate). Each close first posts a note carrying two PDFs named for
 * that one to-do and transition (a status card and the timeline), so the gate's once-per-task and three-per-list rules
 * hold. The intern-request completion exemption is Ali's for intern requests only; it is not used here.
 *
 * Exactly once: each effect is two keys in board_ticket_events, `status:<to>:<transitionId>:s<step>` (the note) and
 * the same key + `:closed` (the gate close), claimed before the write and released if it fails. Replaying a
 * transition writes nothing. A to-do a person already completed by hand is recorded as done without a write.
 *
 * Failure: a Basecamp error never touches our status (the transition is already committed). The effect stays pending;
 * the run stops at it (order is kept) and claims one `syncfail:<transitionId>:<n>` key. Retried on the next status
 * change, on Retry sync (POST /api/board/marketplace/:id/sync) and by the 15-minute board ticket sync. After
 * OUT_OF_SYNC_AT failures the tab shows "Basecamp out of sync" on that row. Not handled: a Basecamp POST that times out
 * after Basecamp wrote it is retried (one duplicate note, never a lost one); a to-do deleted by hand (MissingTodo,
 * counted as a failure every run until a person fixes the list).
 */
import type { CloseTicketResult } from '../ops/basecampTickets';
import type { BcTodo } from '../ops/marketplaceBasecamp';
import type { StoredTicket } from '../board/ticketStore';
import { stepMarker } from './marketplaceTicket';
import { noteHtml, statusCardPage, timelinePage, type SyncLabel, type Transition } from './marketplaceSyncRender';

export const OUT_OF_SYNC_AT = 3;

export type { SyncLabel, Transition } from './marketplaceSyncRender';

/** One Basecamp write on one to-do step. close: post the two PDFs with the note, then close through the gate. */
export interface Effect { key: string; transitionId: string; step: 1 | 2 | 3 | 4; html: string; close: boolean; ifOpen: boolean }

export interface SyncState { pending: number; failures: number; outOfSync: boolean }

const OUTCOME_WORD: Record<string, string> = { lost: 'Lost', expired: 'Expired' };

/** The effects of one transition, in order. Pure. */
export function effectsFor(t: Transition, l: SyncLabel): Effect[] {
  const fx = (step: Effect['step'], html: string, close: boolean, ifOpen = false): Effect =>
    ({ key: `status:${t.to}:${t.id}:s${step}`, transitionId: t.id, step, html, close, ifOpen });
  switch (t.to) {
    case 'submitted':
      return [fx(2, noteHtml(t, l, 'Closed: submitted without a system draft.'), true, true), fx(3, noteHtml(t, l, `Submitted by ${t.actor}.`), true)];
    case 'interview':
      return [fx(4, noteHtml(t, l, `Interview: the client replied (recorded by ${t.actor}).`), false)];
    case 'won':
      return [fx(4, noteHtml(t, l, `Won (recorded by ${t.actor}). The build ladder comes next.`), true)];
    case 'lost':
    case 'expired': {
      const word = OUTCOME_WORD[t.to];
      const reason = t.note ? ` Reason: ${t.note.slice(0, 300)}` : '';
      return [fx(4, noteHtml(t, l, `${word} (recorded by ${t.actor}).${reason}`), true),
        ...([1, 2, 3] as const).map((s) => fx(s, noteHtml(t, l, `Closed: ${t.to}.`), true, true))];
    }
    case 'delivered':
      return [fx(4, noteHtml(t, l, `Delivered (recorded by ${t.actor}).`), false)];
    default:
      return [];
  }
}

const doneKeys = (e: Effect): string[] => (e.close ? [e.key, `${e.key}:closed`] : [e.key]);
const failCount = (done: Set<string>, transitionId: string): number => [...done].filter((k) => k.startsWith(`syncfail:${transitionId}:`)).length;

/** How far behind Basecamp is, from the keys alone (no Basecamp call): the tab's indicator. Pure. */
export function syncState(transitions: Transition[], done: Set<string>, l: SyncLabel): SyncState {
  const pending = transitions.flatMap((t) => effectsFor(t, l)).filter((e) => doneKeys(e).some((k) => !done.has(k)));
  const failures = pending.length ? failCount(done, pending[0].transitionId) : 0;
  return { pending: pending.length, failures, outOfSync: failures >= OUT_OF_SYNC_AT };
}

export interface MarketSyncDeps {
  transitions(opportunityId: string): Promise<Transition[]>;
  posted(ticketId: string): Promise<Set<string>>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  todos(listId: string): Promise<BcTodo[]>;
  /** Post the note; with pdfs, upload them and attach them to the same comment. */
  note(todoId: string, html: string, pdfs: Array<{ name: string; html: string }>): Promise<void>;
  close(todoId: string): Promise<CloseTicketResult>;
}

export class MissingTodoError extends Error {
  constructor(step: number) { super(`The list has no to-do for step ${step}.`); this.name = 'MissingTodoError'; }
}
export class GateRefusedError extends Error {
  constructor(rule: string) { super(`The close gate refused (${rule}).`); this.name = 'GateRefusedError'; }
}

export interface SyncRun extends SyncState { written: number }

/** Apply every pending effect for one opened opportunity, in order. Never throws for a Basecamp failure: it is counted. */
export async function syncOpportunityWith(t: StoredTicket, l: SyncLabel, deps: MarketSyncDeps, now: Date): Promise<SyncRun> {
  const transitions = await deps.transitions(t.subjectId);
  const done = await deps.posted(t.id);
  let todos: BcTodo[] | null = null;
  let written = 0;
  for (const tr of transitions) {
    for (const e of effectsFor(tr, l)) {
      if (doneKeys(e).every((k) => done.has(k))) continue;
      try {
        if (!t.listId) throw new MissingTodoError(e.step); // a ticket row without its list id: nothing to write to
        todos = todos ?? await deps.todos(t.listId);
        const todo = todos.find((x) => String(x.description ?? '').includes(stepMarker(e.step)));
        if (!todo) throw new MissingTodoError(e.step);
        written += await applyEffect(t, e, todo, tr, transitions, l, deps, done, now);
      } catch (err) {
        const n = failCount(done, tr.id) + 1;
        if (await deps.claim(t.id, `syncfail:${tr.id}:${n}`)) done.add(`syncfail:${tr.id}:${n}`);
        console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'marketplace_sync_failed', outcome: 'failure',
          error_class: (err as Error)?.name ?? 'UnknownError', context: { opportunity: t.subjectId, transition: tr.id, to: tr.to, step: e.step, failures: n } }));
        return { ...syncState(transitions, done, l), written };
      }
    }
  }
  return { ...syncState(transitions, done, l), written };
}

/** One effect: the note (with PDFs when it closes), then the gate close. Each key claimed first, released on failure. */
async function applyEffect(t: StoredTicket, e: Effect, todo: BcTodo, tr: Transition, all: Transition[], l: SyncLabel,
  deps: MarketSyncDeps, done: Set<string>, now: Date): Promise<number> {
  let written = 0;
  const skip = e.ifOpen && todo.completed === true && !done.has(e.key);
  for (const key of doneKeys(e)) {
    if (done.has(key)) continue;
    if (!(await deps.claim(t.id, key))) { done.add(key); continue; } // another run took it
    try {
      if (skip || (key.endsWith(':closed') && todo.completed === true)) { /* already done by a person: record, write nothing */ }
      else if (key.endsWith(':closed')) {
        const v = await deps.close(String(todo.id));
        if (!v.ok) throw new GateRefusedError(String(v.rule));
        written++;
      } else {
        const pdfs = e.close ? [statusCardPage(tr, e.step, l, now), timelinePage(all, tr, e.step, l, now)] : [];
        await deps.note(String(todo.id), e.html, pdfs);
        written++;
      }
      done.add(key);
      // Keep the run's cached to-do current: a later transition in this run (lost after submitted) must see it closed.
      if (key.endsWith(':closed')) todo.completed = true;
    } catch (err) {
      await deps.release(t.id, key);
      throw err;
    }
  }
  return written;
}
