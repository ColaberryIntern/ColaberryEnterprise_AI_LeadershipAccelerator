/**
 * R5 Phase 1 — turning mirrored Basecamp todos into spine links, decided before anything
 * is written.
 *
 * WHY THIS IS A SEPARATE, PURE STEP. The ingestion could perfectly well loop over todos and
 * call `linkEvidence` as it goes. It is split because the interesting failure of an
 * ingestion job is not that it throws — it is that it writes the wrong links and reports
 * success. A plan that is computed first can be asserted on directly: given these todos and
 * this map, exactly these links and no others. Testing the side effects instead would mean
 * testing that the database received what the database received.
 *
 * The plan also carries what it REFUSED and why, because the counts are the deliverable
 * nearly as much as the links are. "6,900 todos considered, 256 linked" is the honest
 * headline of this phase, and a job that reported only the 256 would read as complete.
 */
import type { EvidenceLinkInput } from './evidenceLinkService';
import {
  type IngestibleTodo,
  type InitiativeMapEntry,
  type SkipReason,
  type UnmatchedContainer,
  SEED_MAP,
  rankUnmatchedContainers,
  resolveInitiative,
} from './basecampInitiativeMap';

/**
 * Who the spine records as the author of these links.
 *
 * A stable string, not a person: R3 requires `linked_by` on every link so a reader can tell
 * a human judgment from a job's output, and naming Ali here would make every automated
 * guess look like something he decided.
 */
export const INGESTION_ACTOR = 'r5-basecamp-todo-ingestion';

export interface IngestionCoverage {
  /** Rows read from the mirror. */
  considered: number;
  /** Rows that resolved to an initiative. */
  matched: number;
  /** Whole percent, floored. Null when nothing was considered: 0/0 is not 0%. */
  pct: number | null;
}

export interface IngestionPlan {
  links: EvidenceLinkInput[];
  /** Every refusal, counted by reason. Always holds all three keys, including zeros. */
  skipped: Record<SkipReason, number>;
  unmatchedContainers: UnmatchedContainer[];
  coverage: IngestionCoverage;
}

const emptySkips = (): Record<SkipReason, number> => ({
  trashed: 0,
  undeclared_container: 0,
  unusable_row: 0,
});

/**
 * Decide every link this run would make. Pure: no database, no network, no clock.
 *
 * `observed_at` is the todo's Basecamp creation time, never the run's own time. That is the
 * difference between a timeline and a list sorted by when a cron happened to notice things;
 * R3's schema header says as much, and this is the first job that has to honour it.
 */
export function buildIngestionPlan(
  todos: ReadonlyArray<IngestibleTodo>,
  map: ReadonlyArray<InitiativeMapEntry> = SEED_MAP,
  unmatchedLimit = 25,
): IngestionPlan {
  const links: EvidenceLinkInput[] = [];
  const skipped = emptySkips();

  for (const todo of todos) {
    const outcome = resolveInitiative(todo, map);
    if (!outcome.matched) {
      skipped[outcome.reason] += 1;
      continue;
    }

    const { entry, via } = outcome;
    links.push({
      sourceSystem: 'basecamp_todo',
      sourceId: todo.bcId,
      sourceUrl: todo.appUrl ?? null,
      title: todo.title,
      initiativeType: entry.initiativeType,
      initiativeKey: entry.initiativeKey,
      relation: entry.relation,
      observedAt: todo.createdAt,
      linkedBy: INGESTION_ACTOR,
      linkMethod: 'automatic',
      confidence: entry.confidence,
      // The note names the declaration that caused the link, so someone reading a timeline
      // can see WHY this todo is here and go argue with the mapping rather than with the
      // spine. A link whose reasoning is not on the row is one nobody can correct.
      notes:
        `Linked because ${via} "${entry.label}" (${entry.id}) is declared as `
        + `${entry.initiativeKey} [${entry.source}]. ${entry.evidence}`,
    });
  }

  return {
    links,
    skipped,
    unmatchedContainers: rankUnmatchedContainers(todos, map, unmatchedLimit),
    coverage: {
      considered: todos.length,
      matched: links.length,
      // 0/0 is not 0%: an empty mirror has no coverage to report, and printing "0%" would
      // read as "the map covers nothing" when the truth is "there was nothing to cover".
      pct: todos.length === 0 ? null : Math.floor((links.length / todos.length) * 100),
    },
  };
}
