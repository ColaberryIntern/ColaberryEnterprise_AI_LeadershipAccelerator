import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The hourly marketplace job-text purge (Marketplace Intake MK1.4, CC-20261206-ab28), registered out of
 * `schedulerService.ts`, which is over the file ceiling, the same way weeklyLiveBuzzWatchCrons.ts is.
 *
 * WHAT IT DOES. Deletes the text of every marketplace job pasted (or pulled) 24 hours ago or more, keeping only the
 * job id, link, score and our notes, and expires jobs that were never scored. See marketplace/contentRetention.ts.
 *
 * WHY HOURLY, AT MINUTE 17. Upwork's terms cap stored content at 24 hours; an hourly run keeps the worst case at
 * 25 hours of storage, and read-time masking hides anything past 24 hours in between. Minute 17 avoids the top of
 * the hour, where most other crons fire.
 *
 * KILL SWITCH. Admin > Agents can pause MarketplaceContentPurge with no deploy. There is deliberately no env flag
 * that defaults it off: the retention rule must hold from the first deploy. The registry row in
 * agentRegistry/marketplaceContentPurgeAgents.ts must keep `schedule` byte-identical to the expression below.
 */
export const MARKETPLACE_CONTENT_PURGE_AGENT = 'MarketplaceContentPurge';
export const MARKETPLACE_CONTENT_PURGE_SCHEDULE = '17 * * * *';

export function registerMarketplaceContentPurgeCrons(): void {
  cron.schedule('17 * * * *', () => {
    instrumentCronJob('MarketplaceContentPurge', async () => {
      const { purgeExpiredContent } = await import('../marketplace/contentRetention');
      await purgeExpiredContent();
    }).catch((err) => {
      console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'marketplace.content_purge.cron', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
    });
  }, { timezone: 'America/Chicago' });
}
