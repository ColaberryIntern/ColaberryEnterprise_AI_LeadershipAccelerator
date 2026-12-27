import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';

/**
 * Explorer Growth auto-approval timers, Central time.
 *
 * The tick: every minute from 8:00 to 18:59 (Ali, 2026-12-21: "Allow the approval of email every 5
 * minutes based on the auto settings"; every minute since he chose Explorer auto-sends "1 minute
 * apart", 2026-12-26, to reach every Explorer every 3 days). It does nothing unless Ali's
 * `maya_explorer_auto_approve` setting is on, and it sends at most one message per run under an
 * advisory lock (three scheduler instances run in production).
 *
 * The evening job, 19:05, after the window closes: withdraw the Explorer email that did not go out
 * today (autoApproveEndOfDay.ts), then send the reviewer's daily digest (autoApproveDigest.ts). The
 * withdraw is one conditional UPDATE and the digest goes once per day through the send-once ledger,
 * so a second instance or a re-run changes nothing.
 *
 * Both are pausable without a deploy from Admin > Agents, like every job wrapped in
 * `instrumentCronJob`. The runners are imported lazily so registering the timers loads nothing from
 * the outbound queue.
 */
export const MAYA_AUTO_APPROVE_AGENT = 'MayaExplorerAutoApprove';
export const MAYA_AUTO_APPROVE_SCHEDULE = '* 8-18 * * *';
export const MAYA_AUTO_APPROVE_EVENING_AGENT = 'MayaExplorerAutoApproveEvening';
export const MAYA_AUTO_APPROVE_EVENING_SCHEDULE = '5 19 * * *';

function logCronFailure(event: string, err: unknown): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'maya', event,
    outcome: 'failure', error_class: err instanceof Error ? err.name : 'UnknownError',
  }));
}

/** Withdraw first, so the digest's "withdrawn unsent" counts tonight's sweep. Each step's failure is logged apart. */
export async function runAutoApproveEvening(): Promise<void> {
  try {
    const { withdrawUnsentExplorerDrafts } = await import('../maya/autoApprove/autoApproveEndOfDay');
    await withdrawUnsentExplorerDrafts();
  } catch (err: unknown) {
    logCronFailure('maya_auto_approve_end_of_day_failed', err);
  }
  try {
    const { sendDailyDigest } = await import('../maya/autoApprove/autoApproveDigest');
    await sendDailyDigest();
  } catch (err: unknown) {
    logCronFailure('maya_auto_approve_digest_failed', err);
  }
}

export function registerMayaAutoApproveCrons(): void {
  cron.schedule('* 8-18 * * *', () => {
    instrumentCronJob('MayaExplorerAutoApprove', async () => {
      const { runAutoApproveTick } = await import('../maya/autoApprove/autoApproveRun');
      await runAutoApproveTick();
    }).catch((err: unknown) => logCronFailure('maya_auto_approve_cron_failed', err));
  }, { timezone: 'America/Chicago' });

  cron.schedule('5 19 * * *', () => {
    instrumentCronJob('MayaExplorerAutoApproveEvening', runAutoApproveEvening)
      .catch((err: unknown) => logCronFailure('maya_auto_approve_evening_cron_failed', err));
  }, { timezone: 'America/Chicago' });
}
