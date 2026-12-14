/**
 * threeSurfaceShape — does THIS project's STORY-000 row already describe all three surfaces?
 *
 * ## Why a row lookup exists after all
 *
 * `threeSurfaceFlag.ts` argues, correctly for the WRITE path, that there is nothing to look up:
 * every project has a STORY-000 row either way, so the row's existence says nothing about its
 * shape. That argument is about existence. This module asks a different question — not "is there
 * a row" but "what does the row SAY" — and the answer is written in the row itself, in the one
 * column the student's checklist and the verifier both read.
 *
 * The READ path needs it, and the cost of not having it is measured, not theoretical. Before this
 * module, `storyPointsForProject`, `buildVerificationService` and `milestoneService` all called
 * `planStorySpecs` with three arguments, so `threeSurfaces` defaulted false in every production
 * path. With `SBP_THREE_SURFACES` on, that produced two defects at once:
 *
 *   1. The board row listed the composed NINETEEN criteria and the verifier graded against the
 *      old FIVE. A student who built the Command Center alone would have STORY-000 verified with
 *      the operating demo and product demo never written — the three-surface requirement was not
 *      enforced anywhere.
 *   2. The build budget was divided by the same unit count as the old one-surface story, so one
 *      row covering three surfaces paid a third of what the three rows paid.
 *
 * Reading the env flag here instead would reintroduce the orphaning defect `connectedDemoFlag`'s
 * header documents: narrow or retire the rollout and every board already written in the new shape
 * would be graded against criteria it does not show. The row is the commitment; the flag only
 * decides whether to make one. So the shape is resolved from the PROJECT, the same lesson one
 * feature further on.
 *
 * ## Why an exact match and not a heuristic
 *
 * The comparison is the full criteria list, in order, against `threeSurfaceAcceptance()`. Not a
 * length check, not a prefix sniff. A row that has drifted from the current composed list is NOT
 * the three-surface shape as this code understands it, and answering false there is the safe
 * direction: it grades and prices exactly as today while `commandCenterColumnDrift` and the
 * backfill bring the row back into step. A heuristic that said "close enough" would grade a
 * student against criteria their checklist does not show, which is the #1490 defect this
 * codebase has already paid for once.
 *
 * Fails SOFT to false, with the failure logged and classified. Verification and pricing both run
 * repeatedly on a schedule; a throw here would take down a whole run and pay nothing for ANY
 * story on the build, where false degrades the shape question alone and the next run resolves it.
 */
import { normaliseAcceptance } from './commandCenterTaskColumns';
import { threeSurfaceAcceptance } from './threeSurfaceStory';

function warn(event: string, context: Record<string, unknown>, err?: unknown): void {
  const e = err as Error | undefined;
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'sbp-three-surfaces',
    event,
    outcome: 'partial',
    error_class: e ? (e?.constructor?.name ?? 'Error') : undefined,
    context: { ...context, message: e?.message },
  }));
}

/**
 * Is this stored criteria list the composed three-surface one?
 *
 * Exported and pure so the rule can be tested against both shapes without a database, and so
 * there is one definition of the comparison rather than one per caller.
 */
export function isThreeSurfaceAcceptance(stored: unknown): boolean {
  const lines = normaliseAcceptance(stored);
  const expected = threeSurfaceAcceptance();
  if (lines.length !== expected.length) return false;
  return lines.every((line, i) => line === expected[i]);
}

/**
 * Does this project's Command Center row carry the three-surface criteria?
 *
 * `storyId` is the RESOLVED id, not the bare constant: an agent-domain board carries
 * `<domain>.STORY-000` and no bare row at all, so looking up the bare id there would find nothing
 * and answer false for a reason that has nothing to do with the shape. Callers already hold the
 * resolved spec from `commandCenterSpecForProject`; they pass its id.
 *
 * A null id is an ANSWER, not a failure — the platform built the Command Center and there is no
 * story of this shape to judge.
 */
export async function threeSurfaceMaterializedFor(
  projectId: string | null | undefined,
  storyId: string | null | undefined,
): Promise<boolean> {
  if (!projectId || !storyId) return false;
  try {
    /*
     * Imported HERE rather than at module scope, for the measured reason `connectedDemoFlag`
     * records: `models/StudentTask.ts` calls `StudentTask.init(...)` at load, so a top-level
     * import makes this a load-time dependency of everything that imports it, and suites that
     * mock `config/database` as `{ sequelize: { query } }` stop being able to run at all.
     */
    const { default: StudentTask } = await import('../../models/StudentTask');
    const row = await StudentTask.findOne({
      where: { project_id: projectId, story_id: storyId },
      attributes: ['acceptance'],
    });
    if (!row) return false;
    return isThreeSurfaceAcceptance((row as { acceptance?: unknown }).acceptance);
  } catch (err) {
    warn('three_surface_shape_lookup_failed', { projectId, storyId, fell_back_to: false }, err);
    return false;
  }
}
