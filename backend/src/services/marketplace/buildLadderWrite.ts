/**
 * buildLadderWrite - write a Won opportunity's build ladder into its Basecamp list (MK3.2, CC-20261206-ab28).
 *
 * Order (so a failure never leaves a half ladder that cannot finish):
 *   1. refuse unless the opportunity is won (or building: already written) and has its list and a scope note
 *   2. the spec: the stored one if any, else ONE model call, checked, then stored (UNIQUE per opportunity)
 *   3. the whole ladder rendered (pure) before any Basecamp write
 *   4. groups found by name or created; to-dos found by code within their group or created, in order
 *   5. then the done key, a note on the Outcome to-do, and won -> building (system actor)
 *
 * Idempotent: Won twice (or Retry ladder) finds the done key and writes nothing. A run that failed at step 4 resumes
 * from the stored spec and skips everything already written, so the ladder is identical. A model failure stores
 * nothing and writes nothing: the status stays won and the tab offers Retry ladder.
 * Failure modes handled: model timeout or unusable JSON (model_failed), Basecamp error mid-write (partial: what is
 * left is listed), a missing scope (no_scope). Not handled: a person renaming a ladder group by hand (a second group
 * is created on the next run); two processes writing at once (the in-process guard in buildLadderIo covers one).
 */
import type { BcList, BcTodo, NewTodo } from '../ops/marketplaceBasecamp';
import type { StoredTicket } from '../board/ticketStore';
import type { Opportunity } from './opportunityRepo';
import { ladderPlan, ladderPrompt, parseSpec, type BuildSpec, type LadderInput } from './buildLadder';
import { centralDay, listName, platformName, stepMarker } from './marketplaceTicket';

export const KEYS = { done: 'ladder:written' } as const;

export interface LadderDeps {
  opportunity(id: string): Promise<Opportunity | null>;
  ticket(id: string): Promise<StoredTicket | null>;
  scope(id: string): Promise<string | null>;
  services(o: Opportunity): Promise<LadderInput['services']>;
  savedSpec(id: string): Promise<BuildSpec | null>;
  saveSpec(id: string, spec: BuildSpec, by: string): Promise<BuildSpec>;
  model(prompt: { system: string; user: string }): Promise<string>;
  assignees(email: string): Promise<number[]>;
  posted(ticketId: string): Promise<Set<string>>;
  claim(ticketId: string, key: string): Promise<boolean>;
  groups(listId: string): Promise<BcList[]>;
  createGroup(listId: string, name: string): Promise<BcList>;
  todos(listId: string): Promise<BcTodo[]>;
  createTodo(listId: string, t: NewTodo): Promise<BcTodo>;
  note(todoId: string, html: string): Promise<void>;
  building(id: string): Promise<void>;
}

export type LadderOutcome =
  | { kind: 'written' | 'exists'; groups: number; todos: number; url: string | null }
  | { kind: 'partial'; pending: string[]; url: string | null }
  | { kind: 'not_found' | 'not_won' | 'no_list' | 'no_scope' | 'model_failed'; message: string };

const log = (event: string, err: unknown, context: Record<string, unknown>) => console.warn(JSON.stringify({ level: 'warn', service: 'backend',
  event, outcome: 'failure', error_class: (err as Error)?.name ?? 'UnknownError', context }));

async function specFor(o: Opportunity, scope: string, by: string, deps: LadderDeps): Promise<BuildSpec | null> {
  const saved = await deps.savedSpec(o.id);
  if (saved) return saved;
  let content: string;
  try { content = await deps.model(ladderPrompt({ scope, services: await deps.services(o) })); } catch (err) { log('marketplace_ladder_model_failed', err, { id: o.id }); return null; }
  const spec = parseSpec(content);
  if (!spec) { log('marketplace_ladder_model_failed', Object.assign(new Error('unusable spec'), { name: 'ContractViolation' }), { id: o.id }); return null; }
  return deps.saveSpec(o.id, spec, by);
}

export async function writeLadderWith(id: string, by: string, deps: LadderDeps, now: Date): Promise<LadderOutcome> {
  const o = await deps.opportunity(id);
  if (!o) return { kind: 'not_found', message: 'Not found.' };
  if (o.status !== 'won' && o.status !== 'building') return { kind: 'not_won', message: `It is ${o.status}: a ladder is written only once it is won.` };
  const t = await deps.ticket(id);
  if (!t || !t.listId) return { kind: 'no_list', message: 'It has no Basecamp list: press Open first.' };
  if ((await deps.posted(t.id)).has(KEYS.done)) {
    // Written earlier. If the move to building failed then, finish it now (the transition is a no-op when already there).
    if (o.status === 'won') {
      try { await deps.building(id); } catch (err) { log('marketplace_ladder_finish_failed', err, { id }); return { kind: 'partial', pending: ['Status building (press Retry ladder)'], url: o.bcListUrl }; }
    }
    return { kind: 'exists', groups: 3, todos: 0, url: o.bcListUrl };
  }
  const scope = (await deps.scope(id))?.trim();
  if (!scope) return { kind: 'no_scope', message: 'Add the scope in your own words when you mark it won.' };
  const spec = await specFor(o, scope, by, deps);
  if (!spec) return { kind: 'model_failed', message: 'The ladder could not be drafted. Nothing was written; press Retry ladder.' };
  const assigneeIds = await deps.assignees(by);
  const plan = ladderPlan(spec, { opportunityId: id, jobLabel: `${platformName(o.source)} job ${o.sourceJobId}`, listName: listName(o), wonDay: centralDay(now), assigneeIds });
  const pending: string[] = [];
  let written = 0;
  try {
    const have = await deps.groups(t.listId);
    for (const g of plan) {
      const group = have.find((x) => x.name === g.name) ?? await deps.createGroup(t.listId, g.name);
      const there = await deps.todos(String(group.id));
      for (const td of g.todos) {
        if (there.some((x) => String(x.content ?? '').startsWith(`${td.code} `))) continue;
        await deps.createTodo(String(group.id), { content: td.content, description: td.html, assigneeIds, dueOn: td.dueOn });
        written++;
      }
    }
  } catch (err) {
    log('marketplace_ladder_write_failed', err, { id, written });
    pending.push('Finish the build ladder (press Retry ladder)');
    return { kind: 'partial', pending, url: o.bcListUrl };
  }
  if (await deps.claim(t.id, KEYS.done)) {
    try {
      const outcome = (await deps.todos(t.listId)).find((x) => String(x.description ?? '').includes(stepMarker(4)));
      if (outcome) await deps.note(String(outcome.id), `<div><strong>Build ladder written</strong>: ${plan.reduce((n, g) => n + g.todos.length, 0)} to-dos in 3 groups (Control, Release 1, Ship). Run each 🤖 to-do with /loop-architect.</div>`);
      await deps.building(id);
    } catch (err) { log('marketplace_ladder_finish_failed', err, { id }); pending.push('Status building (it moves on the next Retry ladder)'); }
  }
  return pending.length ? { kind: 'partial', pending, url: o.bcListUrl } : { kind: 'written', groups: plan.length, todos: written, url: o.bcListUrl };
}
