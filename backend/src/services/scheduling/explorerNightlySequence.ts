import cron from 'node-cron';
import { instrumentCronJob } from '../cronInstrumentation';
import { runScheduledRecompute } from '../explorerGrowth/explorerProfileService';
import { runScheduledGovernor } from '../explorerGrowth/governor/runGovernor';
import { runScheduledDraftRender } from '../explorerGrowth/drafts/runDraftRender';

/**
 * Explorer Growth OS - the nightly recompute, Governor and draft render as ONE
 * sequence (C108), out of `schedulerService.ts`, which is over the size ceiling.
 *
 * WHY NOT THREE CLOCK TIMES. They used to start at 03:20, 03:50 and 04:10 UTC.
 * The 30-minute gap assumed a 4-second recompute for 153 learners. With 833
 * profiles it took 34 minutes on 3 Nov 2026 and is still growing, so the
 * Governor would have started before the recompute finished. Each step now
 * starts when the one before it ends, however long that takes.
 *
 * WHAT EACH STEP DOES, AND WHAT STAYS SEPARATE:
 *   - Recompute scores and classifies. It decides nothing and sends nothing.
 *   - Governor decides and records. It enqueues nothing and sends nothing; every
 *     row is executed:false. Execution is EPIC 6, behind its own flag.
 *   - Draft render writes copy to statuses the sender never claims (it claims
 *     only status = 'pending'), so nothing here can be sent. It is the one step
 *     that costs money per run.
 *
 * Each step has its own `instrumentCronJob`, so Admin > Agents can pause any one
 * of them, and each runner checks its own flag and returns immediately when off.
 * Sharing a schedule turned nothing on.
 *
 * FAILURE MODES:
 *   - A step throws, or is paused: it is logged and the next step still runs.
 *     The Governor refuses any profile not scored since `startedAt` and records
 *     that as a WAIT row, so a failed recompute produces explained silence rather
 *     than decisions on the previous night's states.
 *   - One learner fails: each batch collects it and carries on.
 *   - The process restarts mid-sequence (a deploy): the remaining steps do not
 *     run that night and there is no automatic retry. The next night is complete,
 *     and every step is safe to rerun by hand through its operator script.
 *   - NOT handled: a sequence that outlasts 24 hours would overlap the next one.
 */
export async function runExplorerNightlySequence(startedAt: Date = new Date()): Promise<void> {
  await instrumentCronJob('ExplorerProfileRecompute', async () => {
    // Wrapped so the callback resolves to void: the BatchResult is of no use here.
    await runScheduledRecompute();
  }).catch((err) => {
    console.error('[Scheduler] ExplorerProfileRecompute failed:', err);
  });

  await instrumentCronJob('ExplorerGovernorDecide', async () => {
    await runScheduledGovernor({ scoredSince: startedAt });
  }).catch((err) => {
    console.error('[Scheduler] ExplorerGovernorDecide failed:', err);
  });

  await instrumentCronJob('ExplorerDraftRender', async () => {
    await runScheduledDraftRender();
  }).catch((err) => {
    console.error('[Scheduler] ExplorerDraftRender failed:', err);
  });
}

/**
 * 07:20 UTC (1:20 AM CST). Still offset from the :00 and every-5-minute jobs so
 * the batch does not contend with them on the shared Postgres, which is why the
 * minute stays :20 and only the hour moved.
 *
 * WHY IT MOVED OFF 03:20 UTC (2026-12-01). It was not a tuning preference: at
 * 03:20 this sequence had stopped completing at all, because 03:20 UTC is
 * 9:20 PM Central, which is the middle of the working evening on a box that
 * took 134 registry deploys in seven days. Every deploy recreates the backend
 * container, and per the failure modes above a restart mid-sequence abandons the
 * remaining steps with no retry. Two consecutive nights, measured on production:
 *
 *   - 2026-11-30 03:20 UTC: recompute scored 114 of 1,302 profiles, then died.
 *     Six deploys landed inside that window.
 *   - 2026-12-01 03:20 UTC: recompute scored 29 profiles in 107 seconds, then
 *     the 03:21:47 restart killed it. The Governor step never ran, on the first
 *     night it had ever been enabled.
 *
 * `ai_agents.ExplorerProfileRecompute` was left stranded at `status='running'`
 * with a `last_run_at` of 2026-11-29 both times, which is what a killed run
 * looks like: no error is recorded, because nothing failed. It was abandoned.
 *
 * WHY 07:20 SPECIFICALLY, from the deploy log rather than from taste. Counting
 * the 134 deploys in /var/log/colaberry-registry-deploys.log by UTC hour over
 * the seven days to 2026-12-01 gives exactly one unbroken quiet band:
 *
 *   06:00 .. 10:59 UTC   0 deploys     (00:00 .. 04:59 Central)
 *   03:00 UTC            9 deploys     <- where this used to start
 *
 * At the observed rate (29 profiles in 107 s) 1,302 profiles take roughly 80
 * minutes, so a 07:20 start finishes around 08:40 UTC with more than two hours
 * of the quiet band still ahead of it, and over an hour of slack behind.
 *
 * WHAT THIS DOES NOT FIX. A deploy can still land at 07:30 and destroy the run;
 * this makes that unlikely rather than impossible. The durable fix is for the
 * sequence to survive a restart, by recording that it has not completed for the
 * day and resuming, and that is deliberately not attempted here: with 134
 * deploys a week, a naive run-on-startup would fire the batch dozens of times a
 * day, which is worse than the problem. It needs a completion record and a
 * lease, which is its own change.
 */
export function registerExplorerNightlySequence(): void {
  cron.schedule('20 7 * * *', () => {
    void runExplorerNightlySequence();
  });
}
