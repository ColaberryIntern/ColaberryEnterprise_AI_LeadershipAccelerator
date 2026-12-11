import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';
import { whenBrandContentEnabled } from '../brandContent/flag';

/**
 * Brand Content Engine crons (BE1.5), registered out of `schedulerService.ts` (over the file ceiling)
 * the same way govProgressCrons.ts is, and ONLY while BRAND_CONTENT_ENGINE_ENABLED is on: off, nothing
 * is scheduled and one structured `brand_content_engine disabled` line (surface: crons) is logged.
 *
 * BrandLinkedInHealth, daily 8:05 AM Central: emails Ali once per account per day when the brand's
 * LinkedIn access ends within 7 days or needs reconnecting (services/brandContent/linkedInHealthJob.ts).
 * Admin > Agents pauses it with no deploy (registry row in agentRegistry/brandContentAgents.ts, whose
 * `schedule` is byte-identical to the expression below).
 */
export const BRAND_LINKEDIN_HEALTH_AGENT = 'BrandLinkedInHealth';
export const BRAND_LINKEDIN_HEALTH_SCHEDULE = '5 8 * * *';

export function registerBrandContentCrons(env: NodeJS.ProcessEnv = process.env): boolean {
  return whenBrandContentEnabled('crons', () => {
    cron.schedule('5 8 * * *', () => {
      instrumentCronJob('BrandLinkedInHealth', async () => {
        const { runBrandLinkedInHealth, defaultHealthDeps } = await import('../brandContent/linkedInHealthJob');
        await runBrandLinkedInHealth(defaultHealthDeps());
      }).catch((err) => {
        console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'brand_linkedin_health_cron_failed', outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
      });
    }, { timezone: 'America/Chicago' });
  }, env);
}
