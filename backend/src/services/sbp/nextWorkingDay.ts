/**
 * One working day after a date, skipping Saturday and Sunday.
 *
 * Lifted out of materializeTasks.ts so legacySurfaceRows.ts can use it without importing
 * that file back and creating a cycle. A leaf module with no imports of its own, which is
 * what makes it safe for anything in the pipeline to depend on.
 *
 * The reasoning it was written with is kept verbatim below.
 */
/**
 * One working day after `from`, skipping Saturday and Sunday.
 *
 * STORY-900 is due the day after STORY-000, which is due on `buildStart`. Sliding over a weekend
 * matters: a demo that falls due on a Saturday reads as already late by Monday morning, and the
 * overdue count on a student's board is the first thing they see.
 *
 * UTC throughout, like every other date computation in this pipeline, so the result does not
 * depend on the timezone of the machine that materialized the board.
 */
export function nextWorkingDay(from: Date): Date {
  const d = new Date(from.getTime() + 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}
