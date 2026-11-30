/**
 * R5 Phase 1 — the rule that decides which Basecamp todo is evidence for which initiative.
 *
 * THIS FILE IS THE WHOLE TICKET. Everything else in R5 is plumbing that already existed:
 * the 8,368 todos are already mirrored into `ops_bc_todos` by `bcSyncService`, and R3's
 * `linkEvidence` is already idempotent and already refuses to resurrect a link a human
 * removed. What did not exist is an answer to "which initiative does this todo belong to",
 * and that answer is the only thing standing between a working spine and a wrong one.
 *
 * ── WHY A DECLARED MAP AND NOT A KEYWORD MATCHER ─────────────────────────────────────────
 *
 * The tempting build is a title matcher: link a todo to `hypothesis_partner_delivered` when
 * its title mentions a partner, and so on. It would produce links for thousands of todos on
 * the first run and it would be wrong in the one way this ladder keeps finding things wrong
 * — invisibly. A wrong link does not look like a bug. It looks like evidence. Ram opens a
 * hypothesis, sees forty linked items, and concludes the bet is being worked; nobody can
 * tell by looking which of the forty are real.
 *
 * So nothing is linked unless a container it lives in has been DECLARED as belonging to an
 * initiative. A todo in an undeclared container is not a failure and not a guess: it is
 * reported as unmatched, with its container named, so the map can be extended deliberately.
 * Coverage is a number on the screen rather than a thing to hope about.
 *
 * ── WHY THE SEED IS DELIBERATELY TINY ────────────────────────────────────────────────────
 *
 * The seed below holds three entries out of 56 Basecamp projects. That is not an unfinished
 * job. Reading the project list, it is obvious that "Middlesex Glass - AIA billing
 * automation", "Salem Glass - Takeoff pilot and ERP modernization" and "ShipCES -
 * Autonomous Brokerage" are live client engagements, and genuinely unclear whether any of
 * them is a "paid 90-day accelerator" pilot in the sense the C0.1 register means — which is
 * the exact question `hypothesis_paid_accelerator` is a bet about. Ali knows. This file does
 * not, and a file that guesses on his behalf produces the invisible-wrong-link failure above.
 *
 * The three seeded entries are the ones whose justification is in the container's own name
 * and admits no second reading. Every other container is offered to Ali as a proposal in the
 * UI, and his assignment is stored in `revenue_ingestion_container_map` — so extending
 * coverage is a decision he makes in a browser, not a deploy somebody has to schedule.
 *
 * ── GRAIN: TODOLIST BEATS PROJECT ────────────────────────────────────────────────────────
 *
 * A project can hold work on several initiatives at once; "Ali Personal" holds 4,180 todos
 * across every workstream Colaberry has. A todolist is the finer grain and therefore the
 * more specific claim, so when both are declared the todolist wins. Declaring a project is
 * still allowed, because some projects really are single-purpose, and forcing those to be
 * declared todolist by todolist would be busywork that decays as lists are added.
 */
import type { InitiativeType, Relation } from './evidenceLinkService';

/** The two Basecamp containers a todo belongs to. Both can carry a declaration. */
export type ContainerKind = 'todolist' | 'project';

export interface ContainerRef {
  kind: ContainerKind;
  id: string;
}

/**
 * One declaration: this Basecamp container's todos are evidence for this initiative.
 *
 * `evidence` is required and is not decoration. The map is the part of this subsystem most
 * likely to be wrong, and a mapping nobody can audit is indistinguishable from a guess six
 * months later. Every entry says why it is justified, in the entry.
 */
export interface InitiativeMapEntry {
  kind: ContainerKind;
  /** Basecamp's own id for the container, as a string (ids exceed 2^31). */
  id: string;
  /** The container's Basecamp name. Carried for readability; never matched on. */
  label: string;
  initiativeType: InitiativeType;
  initiativeKey: string;
  relation: Relation;
  /**
   * How sure this declaration is, 0 to 1, and it reaches the spine as the link's own
   * confidence. R3 requires one on every automatic link, so a reader of a timeline can
   * tell a named partnership from a plausible-looking inference.
   */
  confidence: number;
  evidence: string;
  /** `seed` lives in this file; `assigned` was chosen by a human in the Revenue Room. */
  source: 'seed' | 'assigned';
  assignedBy?: string | null;
}

/**
 * The seeded declarations. Three, for the reason the header gives.
 *
 * Measured against production `ops_bc_projects` / `ops_bc_todos` on 2026-11-29: the ids and
 * todo counts below were read, not assumed.
 */
export const SEED_MAP: ReadonlyArray<InitiativeMapEntry> = [
  {
    kind: 'todolist',
    id: '10378253083',
    label: 'Frontier Lab Partnership - Anthropic & OpenAI',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_partner_delivered',
    // The todos here are the partner conversation itself, not something it produced.
    relation: 'discussed',
    confidence: 0.9,
    evidence:
      'The partner-delivered hypothesis is "Partner-delivered capacity (frontier lab or '
      + 'systems integrator)" and this list names frontier labs in its title. 29 todos in '
      + 'Ali Personal as of 2026-11-29. There is no second reading of what this list is about.',
    source: 'seed',
  },
  {
    kind: 'project',
    id: '47477101',
    label: 'Anthropic Partner Network - 10-Person Onboarding',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_partner_delivered',
    // An onboarding project is delivery work, so what it leaves behind is produced output.
    relation: 'produced',
    confidence: 0.9,
    evidence:
      'A named partner network with onboarding work in flight: 170 todos as of 2026-11-29. '
      + 'Declared at project grain because the whole project is this one motion.',
    source: 'seed',
  },
  {
    kind: 'project',
    id: '17200971',
    label: 'TWC',
    initiativeType: 'hypothesis',
    initiativeKey: 'hypothesis_workforce_funded',
    relation: 'produced',
    confidence: 0.75,
    evidence:
      'The Texas Workforce Commission is a public workforce funder, which is what the '
      + '"Workforce or economic development funded cohort" hypothesis is a bet about. 57 '
      + 'todos as of 2026-11-29. Confidence is 0.75 rather than 0.9 because the project '
      + 'plausibly also holds compliance and reporting work for funding already in place, '
      + 'which is not evidence about winning a NEW funded cohort.',
    source: 'seed',
  },
];

/** The shape `resolveInitiative` needs. A subset of `ops_bc_todos`, nothing more. */
export interface IngestibleTodo {
  bcId: string;
  projectId: string;
  todolistId: string | null;
  todolistName: string | null;
  projectName: string | null;
  title: string;
  appUrl: string | null;
  /** Basecamp's own status: `active` | `completed` | `trashed`. */
  status: string;
  /** When Basecamp recorded the todo. Becomes `observed_at`; never defaulted to now. */
  createdAt: Date;
}

export type MatchOutcome =
  | { matched: true; entry: InitiativeMapEntry; via: ContainerKind }
  | { matched: false; reason: SkipReason; container: ContainerRef | null };

/**
 * Why a todo was not linked. A closed set, because "unmatched" covering both "nobody has
 * declared this container" and "this row is rubbish" would hide the first behind the second.
 */
export type SkipReason =
  /** Basecamp itself says the todo is gone. Not evidence. */
  | 'trashed'
  /** Nothing is wrong; no human has said what initiative this container serves. */
  | 'undeclared_container'
  /** The row cannot be pointed at, so a link to it would lead nowhere. */
  | 'unusable_row';

/**
 * Decide the initiative for one todo. Pure: no database, no clock, no network.
 *
 * Being pure is what makes the map testable at all. The expensive part of getting this wrong
 * is not a crash, it is a plausible wrong answer, and a plausible wrong answer is only
 * catchable by asserting on the decision directly rather than on its side effects.
 */
export function resolveInitiative(
  todo: IngestibleTodo,
  map: ReadonlyArray<InitiativeMapEntry> = SEED_MAP,
): MatchOutcome {
  const container: ContainerRef | null = todo.todolistId
    ? { kind: 'todolist', id: todo.todolistId }
    : (todo.projectId ? { kind: 'project', id: todo.projectId } : null);

  // Basecamp's own `trashed` is checked BEFORE the map, so a trashed todo in a declared
  // container is still refused. Our `is_dismissed` flag is deliberately NOT consulted:
  // dismissing a row from the ops queue is a statement about Ali's attention, not about
  // whether the work happened.
  if (todo.status === 'trashed') {
    return { matched: false, reason: 'trashed', container };
  }

  // `source_id` and `observed_at` are both load bearing in the spine: one is the identity
  // the unique index is built on, the other places the evidence in the story. A row missing
  // either cannot be linked honestly, so it is refused here rather than defaulted.
  if (!todo.bcId.trim()
    || !(todo.createdAt instanceof Date)
    || Number.isNaN(todo.createdAt.getTime())) {
    return { matched: false, reason: 'unusable_row', container };
  }

  // Todolist first: the finer grain is the more specific claim. See the header.
  const byList = todo.todolistId
    ? map.find((e) => e.kind === 'todolist' && e.id === todo.todolistId)
    : undefined;
  if (byList) return { matched: true, entry: byList, via: 'todolist' };

  const byProject = map.find((e) => e.kind === 'project' && e.id === todo.projectId);
  if (byProject) return { matched: true, entry: byProject, via: 'project' };

  return { matched: false, reason: 'undeclared_container', container };
}

/**
 * Merge Ali's stored assignments over the seed.
 *
 * An assignment WINS over a seeded entry for the same container, because the seed is this
 * file's reading of a Basecamp project name and the assignment is a human's. Same precedence
 * the cost panel uses, and for the same reason.
 */
export function effectiveMap(
  assigned: ReadonlyArray<InitiativeMapEntry>,
): InitiativeMapEntry[] {
  const keyOf = (e: InitiativeMapEntry) => `${e.kind}:${e.id}`;
  const out = new Map<string, InitiativeMapEntry>();
  for (const e of SEED_MAP) out.set(keyOf(e), e);
  for (const e of assigned) out.set(keyOf(e), { ...e, source: 'assigned' });
  return [...out.values()];
}

/** One container nobody has declared yet, with how much evidence is sitting behind it. */
export interface UnmatchedContainer {
  kind: ContainerKind;
  id: string;
  label: string;
  todoCount: number;
  /** Most recent `bc_created_at` among its todos, so a dead list is visibly dead. */
  latestAt: string | null;
}

/**
 * Rank the undeclared containers by how many todos they hold, most first.
 *
 * This is the half of the output that makes the small seed honest rather than a shortfall:
 * the containers NOT covered are named and sized, so the gap in coverage is a list Ali can
 * work down instead of an absence he has to notice.
 *
 * Grain note: a todo with a todolist is attributed to its todolist, never rolled up to the
 * project, so assigning the proposal assigns exactly the rows that were counted under it.
 * Offering "Ali Personal, 4,180 todos" as one proposal would invite a single assignment that
 * swept thirty unrelated workstreams into one initiative.
 */
export function rankUnmatchedContainers(
  todos: ReadonlyArray<IngestibleTodo>,
  map: ReadonlyArray<InitiativeMapEntry> = SEED_MAP,
  limit = 25,
): UnmatchedContainer[] {
  const buckets = new Map<string, UnmatchedContainer>();

  for (const todo of todos) {
    const outcome = resolveInitiative(todo, map);
    if (outcome.matched || outcome.reason !== 'undeclared_container') continue;
    if (!outcome.container) continue;

    const { kind, id } = outcome.container;
    const key = `${kind}:${id}`;
    const label = (kind === 'todolist' ? todo.todolistName : todo.projectName)
      // A container Basecamp gave us no name for is still worth proposing; it is named by
      // its id so it can be found, rather than silently dropped for want of a label.
      || `(unnamed ${kind} ${id})`;
    const at = todo.createdAt instanceof Date && !Number.isNaN(todo.createdAt.getTime())
      ? todo.createdAt.toISOString()
      : null;

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { kind, id, label, todoCount: 1, latestAt: at });
      continue;
    }
    existing.todoCount += 1;
    if (at && (!existing.latestAt || at > existing.latestAt)) existing.latestAt = at;
  }

  return [...buckets.values()]
    .sort((a, b) => b.todoCount - a.todoCount || a.label.localeCompare(b.label))
    .slice(0, limit);
}
