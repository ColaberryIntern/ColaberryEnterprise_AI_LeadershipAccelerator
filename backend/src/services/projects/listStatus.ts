/**
 * Derive a task list's status from the tasks inside it, and write it when a task moves.
 *
 * WHY THIS EXISTS (RI-7)
 * All 640 rows in `student_task_lists` read `not_started`. The value is hardcoded at every one of
 * the six creation sites and was never recomputed anywhere, so the column has never once told the
 * truth. It is not a hidden column either: it reaches an admin screen as the per-release badge in
 * `GovManagementPanel`, by way of `factory/govBuildSummary` -> `proposal/govManagementView`. Every
 * gov delivery release has therefore shown "Not started" for as long as the column has existed.
 *
 * A TASK HAS FOUR STATES; A LIST HAS THREE.
 * `StudentTask.status`     = not_started | in_progress | complete | blocked
 * `StudentTaskList.status` = not_started | in_progress | complete
 * `blocked` is not representable on a list, and adding it would be an `ALTER TYPE` -- a schema
 * change, which is an escalation, not something this module decides. So a blocked task rolls up as
 * `in_progress`: the truthful-but-lossy best a three-value enum allows (work started, hit a wall).
 * That flattening is a KNOWN LIMITATION, recorded as one, not an oversight.
 *
 * A HELPER, NOT A SEQUELIZE HOOK.
 * Every transition site ends in `StudentTask.update({ status }, { where })`, which is a BULK
 * update: per-row hooks do not fire for it unless `individualHooks` is set, and a guard that
 * silently does not run is worse than no guard. An explicit call at each site is deterministic and
 * greppable, which is what this repo prefers over clever.
 */
import StudentTask from '../../models/StudentTask';
import StudentTaskList from '../../models/StudentTaskList';
import type { TaskListStatus } from '../../models/StudentTaskList';

/** The only shape the derivation needs. Keeps the pure function testable without the model. */
export interface TaskStatusLike {
  status?: string | null;
}

/**
 * PURE -- the list status implied by its tasks. No I/O, so the whole decision is unit-testable.
 *
 *   every task complete                      -> 'complete'
 *   no tasks at all, or every task not_started -> 'not_started'
 *   anything else (blocked included)         -> 'in_progress'
 *
 * An empty list reads `not_started` rather than `complete`: "there is nothing to do here" and
 * "everything here is done" are different claims, and a vacuous-truth `complete` would show a
 * finished badge on a release that has no stories in it yet.
 *
 * An unrecognized status string counts as started, not as nothing. The column is an enum, so this
 * should be unreachable -- but if a value ever arrives that this code does not know, reading it as
 * "something is happening" is the honest failure direction. Calling it `not_started` would hide it.
 */
export function deriveListStatus(tasks: TaskStatusLike[] | null | undefined): TaskListStatus {
  const statuses = (Array.isArray(tasks) ? tasks : [])
    .map((t) => String(t?.status ?? 'not_started').trim().toLowerCase())
    .filter((s) => s.length > 0);

  if (!statuses.length) return 'not_started';
  if (statuses.every((s) => s === 'complete')) return 'complete';
  if (statuses.every((s) => s === 'not_started')) return 'not_started';
  return 'in_progress';
}

/**
 * Recompute and persist one list's status from its own tasks. Returns the status the list now
 * holds, or null when there was nothing to write.
 *
 * Writes ONLY when the value actually changes, which is what makes this idempotent: running it
 * twice is one write and then none, so `updated_at` does not churn on every task touch and a
 * replayed pipeline leaves the same end state.
 *
 * NEVER THROWS. A status transition that already succeeded must not be reported as failed because
 * a derived column could not be written: the task's own status is the record, and the roll-up is a
 * convenience the backfill script can repair at any time. The failure is logged as a structured
 * event rather than swallowed silently, so a wiring mistake is visible in the logs -- and the
 * per-site tests assert the write POSITIVELY, so this catch cannot hide a hook that is missing.
 *
 * Deliberately NOT called inside a transaction (see the note at the import site): a failed query
 * inside a Postgres transaction poisons it, so catching the error there would be a false comfort --
 * every later statement in that transaction would fail anyway.
 */
export async function recomputeListStatus(
  listId: string | null | undefined,
): Promise<TaskListStatus | null> {
  if (!listId) return null;
  try {
    const list: any = await StudentTaskList.findByPk(String(listId));
    if (!list) return null;

    const tasks: any[] = await StudentTask.findAll({
      where: { task_list_id: String(listId) },
      attributes: ['id', 'status'],
    });

    const next = deriveListStatus(tasks as TaskStatusLike[]);
    if (list.status === next) return next;
    await list.update({ status: next });
    return next;
  } catch (e: any) {
    logRecomputeFailure({ listId: String(listId) }, e);
    return null;
  }
}

/**
 * Recompute the list that owns a given task. This is the call the four single-task transition
 * sites make, because that is the id they have in hand. Same never-throws contract as above.
 */
export async function recomputeListStatusForTask(
  taskId: string | null | undefined,
): Promise<TaskListStatus | null> {
  if (!taskId) return null;
  try {
    const task: any = await StudentTask.findByPk(String(taskId), {
      attributes: ['id', 'task_list_id'],
    });
    // A task with no list is legitimate: several creation paths write `project_id` only. There is
    // nothing to roll up, and that is not an error.
    if (!task || !task.task_list_id) return null;
    return await recomputeListStatus(String(task.task_list_id));
  } catch (e: any) {
    logRecomputeFailure({ taskId: String(taskId) }, e);
    return null;
  }
}

/** One shape for both failure paths, so a log search finds either. */
function logRecomputeFailure(context: Record<string, string>, e: any): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'projects',
    event: 'list_status_recompute_failed',
    outcome: 'failure',
    error_class: e?.name || 'Error',
    context: { ...context, reason: e?.message || 'unknown' },
  }));
}
