import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * Explorer Growth auto-approval, every 5 minutes from 8:00 to 18:55 Central (Ali, 2026-12-21:
 * "Allow the approval of email every 5 minutes based on the auto settings").
 *
 * The tick does nothing unless Ali's `maya_explorer_auto_approve` setting is on, and it sends at
 * most one message per run under an advisory lock (three scheduler instances run in production).
 * Pausable without a deploy from Admin > Agents under `MayaExplorerAutoApprove`, like every job
 * wrapped in `instrumentCronJob`. The runner is imported lazily so registering the timer loads
 * nothing from the outbound queue.
 */
export const MAYA_AUTO_APPROVE_AGENT = 'MayaExplorerAutoApprove';
export const MAYA_AUTO_APPROVE_SCHEDULE = '*/5 8-18 * * *';

export function registerMayaAutoApproveCrons(): void {
  cron.schedule('*/5 8-18 * * *', () => {
    instrumentCronJob('MayaExplorerAutoApprove', async () => {
      const { runAutoApproveTick } = await import('../maya/autoApprove/autoApproveRun');
      await runAutoApproveTick();
    }).catch((err: unknown) => {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'maya', event: 'maya_auto_approve_cron_failed',
        outcome: 'failure', error_class: err instanceof Error ? err.name : 'UnknownError',
      }));
    });
  }, { timezone: 'America/Chicago' });
}
