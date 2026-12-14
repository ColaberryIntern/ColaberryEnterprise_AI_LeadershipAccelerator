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
 * WHY 08:00 CENTRAL (Ali, 2026-12-10). A Weekly Live class runs 18:30 to 19:30 Central, so the
 * next morning is about 13 hours after it ended rather than a full 24. That is deliberate: this is
 * a backlog to clear, and a list that lands at the start of the working day gets acted on, while an
 * evening one waits until morning anyway. The cost is that a class is chased before a full day has
 * passed; the chase caps in recapNudgeRules.ts are what keep that from becoming nagging.
 *
 * KILL SWITCHES. WEEKLY_LIVE_RECAP_NUDGE_ENABLED must be "true" (default off) or the run does
 * nothing, and Admin > Agents can pause WeeklyLiveRecapNudge with no deploy. The registry row in
 * agentRegistry/weeklyLiveRecapNudgeAgents.ts must keep `schedule` byte-identical to the expression
 * below.
 */
export const WEEKLY_LIVE_RECAP_NUDGE_AGENT = 'WeeklyLiveRecapNudge';
export const WEEKLY_LIVE_RECAP_NUDGE_SCHEDULE = '0 8 * * *';

export function registerWeeklyLiveRecapNudgeCrons(): void {
  cron.schedule('0 8 * * *', () => {
    instrumentCronJob('WeeklyLiveRecapNudge', async () => {
      const { runRecapNudge } = await import('../weeklyLive/recap/recapNudgeJob');
      await runRecapNudge();
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.recap_nudge.cron', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
