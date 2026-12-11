/**
 * threeSurfaceFlag — who gets STORY-000 as ONE story that builds all three surfaces.
 *
 * ## What this gate actually protects
 *
 * Not a new feature. A CHANGE to a story 82 projects already carry, 37 of them
 * marked complete.
 *
 * STORY-000's prompt and criteria are compared against each stored row by
 * `commandCenterColumnDrift`, and the backfill rewrites any row that drifts.
 * Changing STORY-000's columns unconditionally would therefore report drift on
 * all 82 rows and rewrite the prompt under 37 students who already finished
 * the work the old prompt described. Ali's instruction was "moving forward",
 * and a flag is the only way to say "moving forward" to code that a backfill
 * also reads.
 *
 * So: off means today's three-row shape, byte for byte. On means new builds
 * get one row covering all three surfaces.
 *
 * ## Why there is no materialized-row lookup here
 *
 * `connectedDemoFlag` and `productDemoFlag` each carry one, because their
 * question is "does this project have this EXTRA row" and the row's existence
 * outlives the flag. This flag's question is different: it decides which
 * SHAPE a STORY-000 row is written in, and every project has a STORY-000 row
 * either way. There is nothing to look up — a row is not evidence of a shape,
 * and inferring one from the other is how a build ends up briefed for three
 * surfaces while its board row describes one.
 *
 * A project whose STORY-000 was written in the old shape and whose flag is
 * later turned on gets the new shape on its next publish, and its completion
 * status is preserved by the keep-complete rule in `materializeTasks` exactly
 * as every other regeneration is.
 *
 * PURE. No I/O, no database.
 */
import { rolloutEnabledFor } from './rolloutFlag';

/**
 * Is the one-story, three-surface shape on for this enrollment?
 *
 * `SBP_THREE_SURFACES` is 'off' (the default), 'all', or a comma-separated
 * list of enrollment ids — the same vocabulary as every other SBP rollout,
 * parsed by the one helper rather than a third copy of it.
 */
export function threeSurfacesEnabledFor(
  enrollmentId: string | null | undefined,
  setting: string | null | undefined,
): boolean {
  return rolloutEnabledFor(enrollmentId, setting);
}
