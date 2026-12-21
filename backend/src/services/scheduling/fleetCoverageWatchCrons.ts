import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * The coverage watch's two crons (board request 3c247412, Basecamp 10624044500, Ali approved 2026-12-21),
 * registered out of `schedulerService.ts`, which is over the file ceiling, like weeklyLiveBuzzWatchCrons.ts.
 *
 * WHAT THEY DO. FleetCoverageSnapshot records, once a day, which timers are watched by nothing and which
 * registry jobs are silent, so the Fleet tab can say when each gap was first seen. FleetCoverageWeeklyEmail
 * tells Kes every Monday what changed. See services/platformOperations/coverageWatch/coverageWatchJob.ts.
 *
 * WHY THESE TIMES. 05:40 Central is after the night's jobs and before anyone opens the page. Monday 07:20
 * Central lands before the working day and clear of the 06:45 and 07:45 briefings.
 *
 * KILL SWITCHES. FLEET_COVERAGE_WEEKLY_ENABLED=false stops the email; Admin > Agents can pause either job.
 * The registry rows in agentRegistry/fleetCoverageWatchAgents.ts must keep `schedule` byte-identical to
 * the expressions below.
 */
export const FLEET_COVERAGE_SNAPSHOT_AGENT = 'FleetCoverageSnapshot';
export const FLEET_COVERAGE_SNAPSHOT_SCHEDULE = '40 5 * * *';
export const FLEET_COVERAGE_WEEKLY_AGENT = 'FleetCoverageWeeklyEmail';
export const FLEET_COVERAGE_WEEKLY_SCHEDULE = '20 7 * * 1';

const onError = (event: string) => (err: unknown) => {
  console.error(JSON.stringify({ level: 'error', service: 'backend', event, outcome: 'failure', error_class: err instanceof Error ? err.name : 'Unknown' }));
};

export function registerFleetCoverageWatchCrons(): void {
  cron.schedule('40 5 * * *', () => {
    instrumentCronJob('FleetCoverageSnapshot', async () => {
      const { runDailyCoverageSnapshot } = await import('../platformOperations/coverageWatch/coverageWatchJob');
      await runDailyCoverageSnapshot();
    }).catch(onError('coverage_watch.snapshot.cron'));
  }, { timezone: 'America/Chicago' });

  cron.schedule('20 7 * * 1', () => {
    instrumentCronJob('FleetCoverageWeeklyEmail', async () => {
      const { runWeeklyCoverageEmail } = await import('../platformOperations/coverageWatch/coverageWatchJob');
      await runWeeklyCoverageEmail();
    }).catch(onError('coverage_watch.weekly.cron'));
  }, { timezone: 'America/Chicago' });
}
