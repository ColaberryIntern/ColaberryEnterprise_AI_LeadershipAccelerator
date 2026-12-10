import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The gov progress poster (GP4, CC-20261205-sch1), registered out of `schedulerService.ts`, which is over the file
 * ceiling, the same way marketplaceContentPurgeCrons.ts is.
 *
 * WHAT IT DOES. While interns work a gov contract, posts short progress notes (a tab started or finished, a document
 * version saved, a question answered, a source file added) on the contract's Basecamp to-do, as Ali, plus one end-of-day
 * summary after 17:00 Central. See services/board/govProgressPoster.ts.
 *
 * WHY :03,:18,:33,:48. Every quarter hour, offset from BoardTicketSync (:07,:22,:37,:52) so the two never post at once.
 *
 * KILL SWITCH. Admin > Agents pauses GovProgressPoster with no deploy (registry row in
 * agentRegistry/govProgressAgents.ts, `schedule` byte-identical to the expression below). Backstop: GOV_PROGRESS_POSTS=off.
 */
export const GOV_PROGRESS_AGENT = 'GovProgressPoster';
export const GOV_PROGRESS_SCHEDULE = '3,18,33,48 * * * *';

export function registerGovProgressCrons(): void {
  cron.schedule('3,18,33,48 * * * *', () => {
    instrumentCronJob('GovProgressPoster', async () => {
      const [{ runGovProgress }, { defaultProgressDeps }] = await Promise.all([
        import('../board/govProgressPoster'), import('../board/govProgressStore')]);
      await runGovProgress(defaultProgressDeps());
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'gov_progress_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
