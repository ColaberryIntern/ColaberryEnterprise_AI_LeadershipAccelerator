/**
 * draftProposal - the proposal drafter (Marketplace Intake MK2.4, CC-20261206-ab28). The system DRAFTS; a person
 * reads, edits and submits on the marketplace. Nothing in this module (or this build) sends anything to a marketplace.
 *
 * Order, each step safe to repeat:
 *   1. Guards: unknown id (not_found); not opened in Basecamp yet, or past drafting (not_open); a post whose text was
 *      deleted after 24 hours (content_purged: "paste the job again", nothing drafted); a post that restricts AI
 *      (ai_restricted: flagged once on the Draft to-do, nothing drafted, until a person sends overrideAiRestriction).
 *   2. Resume: if the newest stored version never reached Basecamp, post that one instead of drafting again.
 *   3. Status -> drafting, then the model (one call, plus ONE regeneration when the checker finds an invented number,
 *      a non-catalog price, an over-long letter or copied job text; after that the draft is kept with [CHECK] marks).
 *   4. Store the draft as the next version, status -> draft_ready.
 *   5. Basecamp, each keyed once in board_ticket_events: `draft:<version>` (comment + draft PDF + check-report PDF +
 *      HTML) on the "Draft proposal" to-do, then `todo2:closed` (only through the two-PDF close gate).
 *
 * Failure: a model timeout, an error, or two unusable answers -> model_failed with a plain message, and status goes
 * back to opened (draft_ready when an earlier version exists, because that draft is still valid). A Basecamp failure
 * after the draft is stored is reported in `pending` and finished by the next press (step 2). Not handled: two
 * processes drafting the same id at once (one process in production; the version key stops a duplicate row).
 */
import type { Opportunity } from './opportunityRepo';
import type { Actor } from './opportunityStatus';
import type { StoredTicket } from '../board/ticketStore';
import type { BcTodo } from '../ops/marketplaceBasecamp';
import type { CloseTicketResult } from '../ops/basecampTickets';
import { stepMarker, platformName } from './marketplaceTicket';
import { checkDraft, detectAiRestriction, parseModelDraft, problemsOf, type DraftChecks, type DraftGrounding, type ProposalDraft } from './draftProposalCheck';
import { draftPrompt } from './draftProposalRender';

export const DRAFTABLE = new Set(['opened', 'drafting', 'draft_ready']);
export const KEYS = { aiFlag: 'airestrict:flag', close: 'todo2:closed', draft: (v: number) => `draft:${v}` } as const;

export interface StoredDraft { id: string; opportunityId: string; version: number; draft: ProposalDraft; checks: DraftChecks; createdBy: string; createdAt: Date }

export interface DraftDeps {
  opportunity(id: string): Promise<Opportunity | null>;
  ticket(id: string): Promise<StoredTicket | null>;
  grounding(o: Opportunity): Promise<Omit<DraftGrounding, 'job'>>;
  latest(id: string): Promise<StoredDraft | null>;
  save(id: string, draft: ProposalDraft, checks: DraftChecks, by: string): Promise<StoredDraft>;
  /** One model call; returns the raw JSON text. Throws on timeout or API error. */
  model(prompt: { system: string; user: string }): Promise<string>;
  transition(id: string, to: string, actor: Actor, note: string): Promise<unknown>;
  todos(listId: string): Promise<BcTodo[]>;
  posted(ticketId: string): Promise<Set<string>>;
  claim(ticketId: string, key: string): Promise<boolean>;
  release(ticketId: string, key: string): Promise<void>;
  postDraft(todoId: string, d: StoredDraft, o: Opportunity): Promise<void>;
  postAiFlag(todoId: string, o: Opportunity): Promise<void>;
  close(todoId: string): Promise<CloseTicketResult>;
}

export type DraftOutcome =
  | { kind: 'drafted'; version: number; draft: ProposalDraft; checks: DraftChecks; pending: string[]; resumed: boolean }
  | { kind: 'not_found' }
  | { kind: 'not_open' | 'content_purged' | 'ai_restricted' | 'model_failed'; message: string };

const log = (level: 'info' | 'warn', event: string, err: unknown, context: Record<string, unknown>) =>
  (level === 'warn' ? console.warn : console.log)(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event,
    outcome: level === 'warn' ? 'failure' : 'success', ...(err ? { error_class: (err as Error)?.name ?? 'UnknownError' } : {}), context }));

const isTimeout = (err: unknown): boolean => /timeout|timed out/i.test(`${(err as Error)?.name ?? ''} ${(err as Error)?.message ?? ''}`);

async function draftTodo(t: StoredTicket, deps: DraftDeps): Promise<string | null> {
  if (!t.listId) return null;
  const found = (await deps.todos(t.listId)).find((x) => String(x.description ?? '').includes(stepMarker(2)));
  return found ? String(found.id) : null;
}

/** Step 5: the Basecamp post and the gated close. Every failure (Basecamp OR the event-key store) lands in pending. */
async function publish(o: Opportunity, t: StoredTicket, d: StoredDraft, deps: DraftDeps): Promise<string[]> {
  try { return await publishSteps(o, t, d, deps); } catch (err) {
    log('warn', 'marketplace_draft_publish_failed', err, { id: o.id, version: d.version });
    return ['Post the draft on Basecamp (press Draft again to finish; it will not redraft)'];
  }
}

async function publishSteps(o: Opportunity, t: StoredTicket, d: StoredDraft, deps: DraftDeps): Promise<string[]> {
  const pending: string[] = [];
  let todoId: string | null = null;
  try { todoId = await draftTodo(t, deps); } catch (err) { log('warn', 'marketplace_draft_todo_lookup_failed', err, { id: o.id }); }
  if (!todoId) return ['Post the draft on the Basecamp "Draft proposal" to-do (to-do not found; press Draft again)'];
  const key = KEYS.draft(d.version);
  if (await deps.claim(t.id, key)) {
    try { await deps.postDraft(todoId, d, o); } catch (err) {
      await deps.release(t.id, key); log('warn', 'marketplace_draft_post_failed', err, { id: o.id, version: d.version });
      return ['Post the draft on Basecamp (press Draft again to finish; it will not redraft)'];
    }
  }
  if (await deps.claim(t.id, KEYS.close)) {
    try {
      const v = await deps.close(todoId);
      if (!v.ok) { await deps.release(t.id, KEYS.close); log('warn', 'marketplace_draft_close_refused', null, { id: o.id, rule: v.rule }); pending.push('Close the Draft proposal to-do (the two-PDF gate refused)'); }
    } catch (err) { await deps.release(t.id, KEYS.close); log('warn', 'marketplace_draft_close_failed', err, { id: o.id }); pending.push('Close the Draft proposal to-do'); }
  }
  return pending;
}

/** Step 3: model, check, at most one regeneration. Returns null when no usable draft came back. */
async function generate(g: DraftGrounding, deps: DraftDeps, aiRestricted: boolean, overriddenBy: string | null): Promise<{ draft: ProposalDraft; checks: DraftChecks } | null> {
  const first = parseModelDraft(await deps.model(draftPrompt(g)));
  const firstChecked = first ? checkDraft(first, g, { regenerated: false, aiRestricted, overriddenBy }) : null;
  if (firstChecked && !firstChecked.needsRegen) return firstChecked;
  const problems = firstChecked ? problemsOf(firstChecked.checks) : ['Your answer was not valid JSON with a coverLetter. Return the JSON object only.'];
  let second: string;
  try { second = await deps.model(draftPrompt(g, problems)); } catch (err) {
    if (!firstChecked) throw err;
    log('warn', 'marketplace_draft_regenerate_failed', err, {});
    return { draft: firstChecked.draft, checks: { ...firstChecked.checks, regenerated: true } };
  }
  const parsed = parseModelDraft(second);
  if (!parsed) return firstChecked ? { draft: firstChecked.draft, checks: { ...firstChecked.checks, regenerated: true } } : null;
  const r = checkDraft(parsed, g, { regenerated: true, aiRestricted, overriddenBy });
  return { draft: r.draft, checks: r.checks };
}

export interface DraftOptions { overrideAiRestriction?: boolean }

/** The drafter with its I/O injected. `by` is the signed-in approver's email. */
export async function draftProposalWith(id: string, by: string, opts: DraftOptions, deps: DraftDeps): Promise<DraftOutcome> {
  const o = await deps.opportunity(id);
  if (!o) return { kind: 'not_found' };
  const t = await deps.ticket(id);
  if (!t) return { kind: 'not_open', message: 'Open it first: the draft goes on its Basecamp list.' };
  if (!DRAFTABLE.has(o.status)) return { kind: 'not_open', message: `It is ${o.status}; drafting is closed.` };

  const latest = await deps.latest(id);
  if (latest && o.status === 'draft_ready' && !(await deps.posted(t.id)).has(KEYS.draft(latest.version))) {
    const pending = await publish(o, t, latest, deps);
    return { kind: 'drafted', version: latest.version, draft: latest.draft, checks: latest.checks, pending, resumed: true };
  }

  const description = o.description ?? '';
  if (o.contentExpired || !description.trim()) {
    return { kind: 'content_purged', message: `The job text was deleted after 24 hours. Paste the job again from ${platformName(o.source)}, then press Draft.` };
  }
  const aiRestricted = detectAiRestriction(o.title, description);
  if (aiRestricted && !opts.overrideAiRestriction) {
    try {
      const todoId = await draftTodo(t, deps);
      if (todoId && (await deps.claim(t.id, KEYS.aiFlag))) {
        try { await deps.postAiFlag(todoId, o); } catch (err) { await deps.release(t.id, KEYS.aiFlag); throw err; }
      }
    } catch (err) { log('warn', 'marketplace_draft_ai_flag_failed', err, { id }); }
    return { kind: 'ai_restricted', message: 'The job post restricts AI-written proposals, so no draft was made. Write it yourself, or press Draft anyway to override.' };
  }

  const person: Actor = { kind: 'person', email: by };
  const overriddenBy = aiRestricted ? by : null;
  if (o.status !== 'drafting') await deps.transition(id, 'drafting', person, aiRestricted ? 'drafting (AI restriction overridden)' : 'drafting');
  let made: { draft: ProposalDraft; checks: DraftChecks } | null = null;
  let failure: unknown = null;
  try {
    const g: DraftGrounding = { job: { platform: platformName(o.source), title: o.title, description }, ...(await deps.grounding(o)) };
    made = await generate(g, deps, aiRestricted, overriddenBy);
  } catch (err) { failure = err; }
  if (!made) {
    log('warn', 'marketplace_draft_failed', failure, { id, timeout: isTimeout(failure) });
    const back = latest ? 'draft_ready' : 'opened';
    await deps.transition(id, back, person, 'draft failed');
    const why = isTimeout(failure) ? 'The AI took too long to answer' : failure ? 'The AI draft could not be written right now' : 'The AI sent back an unusable draft twice';
    return { kind: 'model_failed', message: `${why}, so nothing was drafted. Status is back to ${back === 'opened' ? 'opened' : 'draft ready'}; press Draft to try again.` };
  }
  const stored = await deps.save(id, made.draft, made.checks, by);
  await deps.transition(id, 'draft_ready', person, `draft v${stored.version}`);
  const pending = await publish(o, t, stored, deps);
  return { kind: 'drafted', version: stored.version, draft: stored.draft, checks: stored.checks, pending, resumed: false };
}
