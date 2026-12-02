import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The nightly buzz watch (Basecamp WL9.2, CC-20261124-iwlu, 2026-12-02), registered out of
 * `schedulerService.ts`, which is over the file ceiling, the same way boardTicketSyncCrons.ts is.
 *
 * WHAT IT DOES. Re-runs the buzz check for every trend Short that has not posted yet, keeps the result,
 * and emails Ali once if a pass turned into a fail. See services/weeklyLive/buzzWatch/buzzWatchJob.ts.
 *
 * WHY 02:00 CENTRAL. After the day's YouTube views settle and long before the morning post slots; the
 * YouTube quota resets at midnight Pacific (02:00 Central), so the run starts on a fresh allowance.
 *
 * KILL SWITCHES. WEEKLY_LIVE_BUZZ_WATCH_ENABLED must be "true" (default off) or the run does nothing,
 * and Admin > Agents can pause WeeklyLiveBuzzWatch with no deploy. The registry row in
 * agentRegistry/weeklyLiveBuzzWatchAgents.ts must keep `schedule` byte-identical to the expression below.
 */
export const WEEKLY_LIVE_BUZZ_WATCH_AGENT = 'WeeklyLiveBuzzWatch';
export const WEEKLY_LIVE_BUZZ_WATCH_SCHEDULE = '0 2 * * *';

export function registerWeeklyLiveBuzzWatchCrons(): void {
  cron.schedule('0 2 * * *', () => {
    instrumentCronJob('WeeklyLiveBuzzWatch', async () => {
      const { runBuzzWatch } = await import('../weeklyLive/buzzWatch/buzzWatchJob');
      await runBuzzWatch();
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.buzz_watch.cron', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
