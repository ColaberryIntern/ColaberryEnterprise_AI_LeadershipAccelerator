import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * Date Night Picks: every Monday at 7:00 AM Central, find this week's five real date options and email
 * them to the voters (Phase 1: Ali only). See services/spark/datePicksService.ts.
 *
 * FAILURE PATH (Failure-First Design)
 * 1. WHAT IF IT FAILS? instrumentCronJob records a failed run against the SparkDatePicks agent row. A week
 *    with no usable options is not a failure: it logs `skipped` and sends nothing (never a thin list).
 * 2. RETRIES? None in-process. The search is not retried (a retry could bill twice) and the email is
 *    guarded by sentAt, so the job is safe to run again by hand the same week: `runWeeklyPicks()`
 *    returns the stored week and sends only if the earlier send did not go out.
 * 3. RECOVERY: run it by hand inside the backend container (see the runbook in the PR), or wait for the
 *    next Monday; nothing downstream depends on it.
 * 4. HANDLED: search error, unreadable answer, unsourced or over-budget options, unreadable family calendar,
 *    a blocked or failed email, an overlapping run. NOT HANDLED: a showtime changed after the search.
 */
export const DATE_PICKS_SCHEDULE = '0 7 * * 1';

let inFlight = false;

export function registerDatePicksCrons(): void {
  cron.schedule(DATE_PICKS_SCHEDULE, () => {
    if (inFlight) return;
    inFlight = true;
    // A literal, not a constant: the cron registry guard reads names from source.
    instrumentCronJob('SparkDatePicks', async () => {
      const { runWeeklyPicks } = await import('../spark/datePicksService');
      const r = await runWeeklyPicks();
      process.stdout.write(`${JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'spark-date-picks', event: 'run_complete', outcome: 'success', context: r })}\n`);
    }).catch((err) => {
      console.error('[Scheduler] SparkDatePicks failed:', err);
    }).finally(() => { inFlight = false; });
  }, { timezone: 'America/Chicago' });
}
