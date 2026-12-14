/**
 * productDemoFlag — who gets STORY-950, and who keeps it.
 *
 * The same three questions `connectedDemoFlag.ts` answers for STORY-900, for the third surface:
 * is it on for this enrollment, does this project already carry the row, and should a publish
 * render it.
 *
 * ## The parse is now lifted, as this header's earlier version promised
 *
 * This file used to say: there are two rollout flags of this shape, three is the house threshold
 * for lifting shared logic, and "when a third arrives, all three collapse into one parameterised
 * helper and this comment is the note that says so."
 *
 * The third arrived — `threeSurfaceFlag` — so the parse now lives once, in `rolloutFlag.ts`,
 * and this module delegates to it. `connectedDemoFlag` deliberately still holds its own copy: it
 * gates 10 live student rows, and rewiring a shipped gate to tidy a duplication is a worse trade
 * than one remaining copy with a note on it. Fold it in when something else needs that file.
 *
 * What did NOT move is everything below the parse. The soft/strict pair and the write-path rule
 * are about what a wrong answer costs *this* story, and they are not shared logic.
 *
 * ## The two behaviours that are copied deliberately, not by habit
 *
 * 1. OMITTING THE SETTING MEANS OFF. Deploying this changes nothing for anybody until somebody
 *    sets `SBP_PRODUCT_DEMO`. A step that adds a task to a student's board mid-cohort has no
 *    other honest default.
 * 2. A SOFT LOOKUP AND A STRICT ONE. A read path that runs again on a schedule can afford to
 *    answer `false` when the database is unreachable, because the next run corrects it. A path
 *    whose answer LATCHES cannot: a wrong `false` there shrinks a completion denominator and
 *    marks a build finished with this story unverified, permanently. Those are different
 *    functions, not one function with a flag, so a caller cannot pick the wrong behaviour by
 *    leaving an argument out.
 *
 * The model import is deferred inside each function for the reason `connectedDemoFlag.ts`
 * records: `models/StudentTask.ts` calls `StudentTask.init(...)` at load, so importing it at
 * module scope makes it a load-time dependency of everything that imports this file, and suites
 * that mock `config/database` as `{ sequelize: { query } }` stop being able to run at all.
 */
import { PRODUCT_DEMO_STORY_ID } from './productDemoStory';
import { rolloutEnabledFor } from './rolloutFlag';

/**
 * Is the Product Demo on for this enrollment?
 *
 * `SBP_PRODUCT_DEMO` is 'off' (the default), 'all', or a comma-separated list of enrollment ids —
 * the same three-way shape as `SBP_CONNECTED_DEMO` and `SBP_AGENT_SCOPING`, deliberately. This
 * codebase has one convention for "narrow a rollout to named accounts" and a second one would be
 * a second thing to get wrong.
 */
export function productDemoEnabledFor(
  enrollmentId: string | null | undefined,
  setting: string | null | undefined,
): boolean {
  return rolloutEnabledFor(enrollmentId, setting);
}

function warn(event: string, context: Record<string, unknown>, err?: unknown): void {
  const e = err as Error | undefined;
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'sbp-product-demo',
    event,
    outcome: 'partial',
    error_class: e ? (e?.constructor?.name ?? 'Error') : undefined,
    context: { ...context, message: e?.message },
  }));
}

/**
 * Does this project already carry the Product Demo story on its board?
 *
 * THE source of truth for every read path. A row exists only because a publish decided it should,
 * so this answer survives the env flag changing underneath it. Fails SOFT to false and logs the
 * failure with its `error_class`, which is what separates it from the silent swallow CLAUDE.md
 * forbids.
 */
export async function productDemoMaterializedFor(projectId: string | null | undefined): Promise<boolean> {
  if (!projectId) return false;
  try {
    const { default: StudentTask } = await import('../../models/StudentTask');
    const n = await StudentTask.count({
      where: { project_id: projectId, story_id: PRODUCT_DEMO_STORY_ID },
    });
    return n > 0;
  } catch (err) {
    warn('product_demo_row_lookup_failed', { projectId, fell_back_to: false }, err);
    return false;
  }
}

/**
 * Thrown by the strict lookup. Carries a stable `error_class`, because a caller that latches has
 * to be able to tell "no row" from "could not tell", and those are the same value otherwise.
 */
export class ProductDemoLookupFailed extends Error {
  readonly name = 'ProductDemoLookupFailed';

  readonly error_class = 'ProductDemoLookupFailed';

  constructor(readonly projectId: string, cause: unknown) {
    super(
      `could not determine whether project ${projectId} has a Product Demo story, so no `
      + 'conclusion about its completeness is safe to record: '
      + (cause instanceof Error ? cause.message : String(cause)),
    );
  }
}

/**
 * The same question, for callers whose answer LATCHES.
 *
 * Identical to `productDemoMaterializedFor` except that a failed lookup THROWS rather than
 * answering `false`. Use this wherever a wrong `false` cannot be corrected by a later run.
 */
export async function productDemoMaterializedForStrict(
  projectId: string | null | undefined,
): Promise<boolean> {
  // No project id is an ANSWER, not a failure: nothing can hold a row. Same as the soft path.
  if (!projectId) return false;
  try {
    const { default: StudentTask } = await import('../../models/StudentTask');
    const n = await StudentTask.count({
      where: { project_id: projectId, story_id: PRODUCT_DEMO_STORY_ID },
    });
    return n > 0;
  } catch (err) {
    warn('product_demo_row_lookup_failed_strict', { projectId, refused: true }, err);
    throw new ProductDemoLookupFailed(projectId, err);
  }
}

/**
 * The WRITE-path answer: render and materialize the product demo for this publish?
 *
 * `enabled OR already materialized`, and the second half is load-bearing. A republish of a build
 * that already has the row must keep rendering STORY-950.md even if the flag has since been
 * turned off for that enrollment, or the student is left holding a task whose instructions have
 * disappeared from their repository. The row is the commitment; the flag only decides whether to
 * make one.
 */
export async function productDemoForPublish(
  projectId: string | null | undefined,
  enrollmentId: string | null | undefined,
  setting: string | null | undefined,
): Promise<boolean> {
  if (productDemoEnabledFor(enrollmentId, setting)) return true;
  return productDemoMaterializedFor(projectId);
}
