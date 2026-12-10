import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The nightly recap nudge (WL1.4, Ali 2026-12-10), registered out of `schedulerService.ts`, which
 * is over the file ceiling, the same way weeklyLiveBuzzWatchCrons.ts is.
 *
 * WHAT IT DOES. Finds every class whose guests never received a recap, emails Ali one list, and
 * records that it was said so it is not said again tomorrow. See
 * services/weeklyLive/recap/recapNudgeJob.ts.
 *
 * WHY 20:00 CENTRAL. A Weekly Live class runs 18:30 to 19:30 Central, so an evening slot the next
 * day puts the first reminder about 25 hours after the class ended, which is the "left unsent for
 * 24 hours" this was asked for. A morning slot would be more useful for clearing a backlog but
 * would fire about 13 hours after class and read as nagging on the same working day.
 *
 * KILL SWITCHES. WEEKLY_LIVE_RECAP_NUDGE_ENABLED must be "true" (default off) or the run does
 * nothing, and Admin > Agents can pause WeeklyLiveRecapNudge with no deploy. The registry row in
 * agentRegistry/weeklyLiveRecapNudgeAgents.ts must keep `schedule` byte-identical to the expression
 * below.
 */
export const WEEKLY_LIVE_RECAP_NUDGE_AGENT = 'WeeklyLiveRecapNudge';
export const WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE = '0 20 * * *';

export function registerWeeklyLiveRecapNudgeCrons(): void {
  cron.schedule('0 20 * * *', () => {
    instrumentCronJob('WeeklyLiveRecapNudge', async () => {
      const { runRecapNudge } = await import('../weeklyLive/recap/recapNudgeJob');
      await runRecapNudge();
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.recap_nudge.cron', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
