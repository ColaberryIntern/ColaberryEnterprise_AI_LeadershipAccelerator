/**
 * marketplaceTicket - Open an opportunity: its own Basecamp list, 4 to-dos, the Brief (Marketplace Intake MK2.3,
 * CC-20261206-ab28). Ali, 2026-12-05: "every one that shows on my list in SYNAPSE and I click on it, it creates a list in
 * bc, brief etc.", like the intern gov projects (modeled on board/govTicket.ensureGovTicketWith).
 *
 * The steps, each idempotent, so ANY press finishes whatever an earlier press left undone (spec section 7):
 *   1 list      the stored list (board_tickets 'marketplace'), else a list in the project whose description carries
 *               "Marketplace opportunity id: <uuid>" (adopted), else a new list. Name "<Platform> · job <id> · <score>".
 *   2 to-dos    the 4 initial to-dos, each found by its "Marketplace step N of 4" marker before one is created; every
 *               one assigned (Ali + the person who pressed Open, when they are in the project) and dated.
 *   3 record    board_tickets row (to-do 1), bc_list_id/url on the opportunity, status -> opened as the person.
 *   4 Brief     postBriefWith('marketplace', 'initial'): key brief:initial, so it posts once.
 *   5 score     the one-page score card PDF on to-do 1: key scorecard:initial.
 *   6 close     to-do 1 through the two-PDF gate (basecampTickets.closeTicket): key todo1:closed. A refusal leaves it open.
 *
 * Upwork content (Ali, 2026-12-06): Basecamp outlives the 24-hour window, so nothing here writes the job's title,
 * description, budget or client figures to Basecamp: only the job id, link, our score and reasoning, and our services.
 *
 * Failure: steps 1-2 failing is `failed` (logged marketplace_ticket_open_failed); nothing is recorded, and the next press
 * adopts the list and the to-dos already made. Steps 4-6 failing leave the list opened with `pending` naming what is left
 * (each claim is released, so the next press retries it). A store failure in step 3 propagates (route 500). No automatic
 * retries: the Open button is the retry. Concurrent presses in one process share one run (inflight map).
 */
import type { Opportunity } from './opportunityRepo';
import type { Actor } from './opportunityStatus';
import type { NewTicket, StoredTicket } from '../board/ticketStore';
import type { BcList, BcTodo, NewTodo } from '../ops/marketplaceBasecamp';
import type { CloseTicketResult } from '../ops/basecampTickets';
import type { BriefPostOutcome } from '../board/boardBriefTicket';
import { ALI_PERSON_ID } from '../ops/marketplaceBasecamp';
import { priceRange, type BriefService } from './marketplaceBrief';
import { publicReason } from './scoreReasonPublic';

const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const PLATFORM: Readonly<Record<string, string>> = { upwork: 'Upwork', freelancer: 'Freelancer', linkedin: 'LinkedIn', manual: 'Marketplace' };
export const OPENABLE = new Set(['scored', 'rejected']);
export const KEYS = { brief: 'brief:initial', score: 'scorecard:initial', close: 'todo1:closed' } as const;

export const listMarker = (id: string): string => `Marketplace opportunity id: ${id}`;
export const stepMarker = (n: number): string => `Marketplace step ${n} of 4`;
export const platformName = (source: string): string => PLATFORM[source] ?? 'Marketplace';

/** "<Platform> · job <id> · <score>": our data only (no job title; it is the marketplace's text). Max 120 chars. */
export function listName(o: Pick<Opportunity, 'source' | 'sourceJobId' | 'score'>): string {
  return `${platformName(o.source)} · job ${o.sourceJobId.slice(0, 80)} · ${o.score ?? 'unscored'}`.slice(0, 120);
}

/** YYYY-MM-DD in Central time. */
export function centralDay(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

const atNoon = (day: string) => new Date(`${day}T12:00:00Z`);
const isWeekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** `n` working days after `day` (Mon-Fri); n = 0 gives `day` itself, moved forward off a weekend. */
export function addWorkdays(day: string, n: number): string {
  const d = atNoon(day);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  for (let left = n; left > 0;) { d.setUTCDate(d.getUTCDate() + 1); if (!isWeekend(d)) left -= 1; }
  return d.toISOString().slice(0, 10);
}

/** `n` calendar days after `day`, moved forward off a weekend. */
export function addDaysToWeekday(day: string, n: number): string {
  const d = atNoon(day); d.setUTCDate(d.getUTCDate() + n);
  while (isWeekend(d)) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export interface TodoSpec { step: number; content: string; dueOn: string }

/** The 4 initial to-dos of spec section 7: today, +1 and +2 working days, +14 days. */
export function initialTodos(o: Pick<Opportunity, 'source'>, now: Date): TodoSpec[] {
  const today = centralDay(now);
  return [
    { step: 1, content: 'Brief and score', dueOn: addWorkdays(today, 0) },
    { step: 2, content: 'Draft proposal', dueOn: addWorkdays(today, 1) },
    { step: 3, content: `Review and submit on ${platformName(o.source)} (person only)`, dueOn: addWorkdays(today, 2) },
    { step: 4, content: 'Outcome: won or lost', dueOn: addDaysToWeekday(today, 14) },
  ];
}

/** The list description: link, score, our reasons, our services, the rule, the marker. No job text. */
export function listDescription(o: Opportunity, services: readonly BriefService[]): string {
  const rows = Array.isArray(o.scoreBreakdown) ? (o.scoreBreakdown as Array<{ factor?: unknown; points?: unknown; max?: unknown; reason?: unknown }>) : [];
  const link = o.url && /^https?:\/\//i.test(o.url) ? `<a href="${esc(o.url)}">${esc(o.url)}</a>` : 'no link stored';
  return [
    `<p><strong>One list for one marketplace opportunity.</strong> The system drafts; a person reviews and submits on ${esc(platformName(o.source))}. Nothing here submits anything.</p>`,
    `<p>Job: ${link}<br>Score: ${esc(o.score ?? 'not scored')}${o.band ? ` (${esc(o.band)})` : ''}</p>`,
    rows.length ? `<p><strong>Why this score</strong></p><ul>${rows.map((r) => `<li>${esc(r.factor)}: ${esc(r.points)} of ${esc(r.max)}, ${esc(publicReason(r.factor, r.reason))}</li>`).join('')}</ul>` : '',
    `<p><strong>Matched services</strong></p>${services.length ? `<ul>${services.map((s) => `<li>${esc(s.name)}: ${esc(priceRange(s))}</li>`).join('')}</ul>` : '<p>None.</p>'}`,
    '<p>The job text itself stays on the marketplace (Upwork terms): this list keeps only the link, the score and our notes.</p>',
    `<p>${esc(listMarker(o.id))}</p>`,
  ].join('');
}

const todoDescription = (step: number, o: Pick<Opportunity, 'id'>): string =>
  `<p>${esc(stepMarker(step))} · ${esc(listMarker(o.id))}</p>${step === 3 ? '<p>Only a person submits. Mark it submitted in SYNAPSE afterwards.</p>' : ''}`;

export interface MarketTicketDeps {
  opportunity(id: string): Promise<Opportunity | null>;
  services(ids: string[]): Promise<BriefService[]>;
  stored(id: string): Promise<StoredTicket | null>;
  posted(ticketId: string): Promise<Set<string>>;
  findList(marker: string): Promise<BcList | null>;
  getList(listId: string): Promise<BcList>;
  createList(name: string, description: string): Promise<BcList>;
  todos(listId: string): Promise<BcTodo[]>;
  createTodo(listId: string, t: NewTodo): Promise<BcTodo>;
  personId(email: string): Promise<number | null>;
  save(t: NewTicket): Promise<StoredTicket>;
  saveBcList(id: string, listId: string, url: string): Promise<void>;
  transition(id: string, to: string, actor: Actor, note: string): Promise<unknown>;
  postBrief(id: string, by: string): Promise<BriefPostOutcome>;
  postScoreCard(todoId: string, o: Opportunity): Promise<void>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  close(todoId: string): Promise<CloseTicketResult>;
  project(): string;
  now(): Date;
}

export type MarketTicketOutcome =
  | { kind: 'opened' | 'exists'; url: string; pending: string[] }
  | { kind: 'not_found' }
  | { kind: 'not_scored'; message: string }
  | { kind: 'failed'; message: string };

const log = (level: 'info' | 'warn', event: string, err: unknown, context: Record<string, unknown>) =>
  (level === 'warn' ? console.warn : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
    outcome: level === 'warn' ? 'failure' : 'success', ...(err ? { error_class: (err as Error)?.name ?? 'UnknownError' } : {}), context }));

/** Steps 1-2 (Basecamp only): the list and its 4 to-dos, adopted or made. Returns the list and to-do 1. */
async function listAndTodos(o: Opportunity, actorEmail: string, deps: MarketTicketDeps, stored: StoredTicket | null): Promise<{ list: BcList; todo1: BcTodo }> {
  const list = stored?.listId ? await deps.getList(stored.listId)
    : (await deps.findList(listMarker(o.id))) ?? await deps.createList(listName(o), listDescription(o, await deps.services(o.matchedServiceIds)));
  const listId = String(list.id);
  const have = await deps.todos(listId);
  let assignees: number[] | null = null;
  const byStep = new Map<number, BcTodo>();
  for (const spec of initialTodos(o, deps.now())) {
    const found = have.find((t) => String(t.description ?? '').includes(stepMarker(spec.step)));
    if (found) { byStep.set(spec.step, found); continue; }
    if (!assignees) {
      let clicker: number | null = null;
      try { clicker = await deps.personId(actorEmail); } catch (err) { log('warn', 'marketplace_ticket_people_failed', err, { id: o.id }); }
      assignees = [...new Set([ALI_PERSON_ID, ...(clicker ? [clicker] : [])])];
    }
    byStep.set(spec.step, await deps.createTodo(listId, { content: spec.content, description: todoDescription(spec.step, o), assigneeIds: assignees, dueOn: spec.dueOn }));
  }
  return { list, todo1: byStep.get(1)! };
}

/** Steps 4-6. Each failure is logged, its claim released, and named in `pending`; the list stays opened. */
async function finish(o: Opportunity, ticket: StoredTicket, actorEmail: string, deps: MarketTicketDeps, done: Set<string>): Promise<string[]> {
  const pending: string[] = [];
  if (!done.has(KEYS.brief)) {
    try {
      const r = await deps.postBrief(o.id, actorEmail);
      if (r === 'not_found' || r === 'no_ticket') pending.push('Brief');
    } catch (err) { log('warn', 'marketplace_ticket_brief_failed', err, { id: o.id }); pending.push('Brief'); }
  }
  if (!done.has(KEYS.score) && (await deps.claim(ticket.id, KEYS.score))) {
    try { await deps.postScoreCard(ticket.todoId, o); } catch (err) {
      await deps.release(ticket.id, KEYS.score); log('warn', 'marketplace_ticket_scorecard_failed', err, { id: o.id }); pending.push('Score card');
    }
  }
  if (!done.has(KEYS.close) && !pending.length && (await deps.claim(ticket.id, KEYS.close))) {
    try {
      const v = await deps.close(ticket.todoId);
      if (!v.ok) { await deps.release(ticket.id, KEYS.close); log('warn', 'marketplace_ticket_close_refused', null, { id: o.id, rule: v.rule }); pending.push('Close to-do 1 (the two-PDF gate refused)'); }
    } catch (err) { await deps.release(ticket.id, KEYS.close); log('warn', 'marketplace_ticket_close_failed', err, { id: o.id }); pending.push('Close to-do 1'); }
  } else if (!done.has(KEYS.close) && pending.length) pending.push('Close to-do 1');
  return pending;
}

/** The flow with its I/O injected (see the header for the order). */
export async function ensureMarketplaceTicketWith(id: string, actorEmail: string, deps: MarketTicketDeps): Promise<MarketTicketOutcome> {
  const o = await deps.opportunity(id);
  if (!o) return { kind: 'not_found' };
  const stored = await deps.stored(id);
  if (!stored && !OPENABLE.has(o.status)) {
    return { kind: 'not_scored', message: o.status === 'new' ? 'Score it first: an unscored job cannot be opened.' : `It is ${o.status}; it can no longer be opened.` };
  }
  const done = stored ? await deps.posted(stored.id) : new Set<string>();
  if (stored && o.bcListUrl && !OPENABLE.has(o.status) && Object.values(KEYS).every((k) => done.has(k))) {
    return { kind: 'exists', url: stored.url, pending: [] };
  }
  let made: { list: BcList; todo1: BcTodo };
  try { made = await listAndTodos(o, actorEmail, deps, stored); } catch (err) {
    log('warn', 'marketplace_ticket_open_failed', err, { id });
    return { kind: 'failed', message: 'Basecamp did not open the list. Press Open again in a minute; nothing is duplicated.' };
  }
  const listId = String(made.list.id);
  const url = String(made.list.app_url ?? stored?.url ?? '');
  const ticket = stored ?? await deps.save({ subjectType: 'marketplace', subjectId: id, kind: o.source, bucket: deps.project(), todoId: String(made.todo1.id), listId, url, createdBy: actorEmail });
  if (o.bcListId !== listId || o.bcListUrl !== ticket.url) await deps.saveBcList(id, listId, ticket.url);
  if (OPENABLE.has(o.status)) await deps.transition(id, 'opened', { kind: 'person', email: actorEmail }, 'opened from SYNAPSE');
  const pending = await finish(o, ticket, actorEmail, deps, done);
  return { kind: stored ? 'exists' : 'opened', url: ticket.url, pending };
}
