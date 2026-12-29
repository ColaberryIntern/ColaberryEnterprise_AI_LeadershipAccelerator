/**
 * The batch's report: every timer's answer, the totals, and the comparison with the Operations page.
 *
 * Pure. The page counts call sites and Ellis counts timers, so the comparison is made the page's way:
 * every call site except the scheduler's two starter lines carries one answer, and those two lines name
 * no timer, so the page counts them as watched by nothing. Task 1's third criterion is this comparison
 * against the page's 8 December figures; EXPLAINING a difference stays a person's job.
 */
import { answerTimer, type TimerRead } from './timerWatched';
import type { TimerAnswer, TimerRunPlan, Verdict } from './timerWatchTypes';

/** The Operations page on 8 December 2026, as named in task 1's acceptance criteria (capabilities/platform.json). */
export const PAGE_BASELINE = { date: '2026-12-08', sites: 134, unwatched: 91 } as const;

export interface PageFigures { sites: number; unwatched: number }

export interface TimerWatchReport {
  counts: TimerRunPlan['counts'];
  totals: Record<Verdict, number>;
  /** Lookups that errored or whose run could not be recorded. Above zero, the batch cannot be signed as matching. */
  failed_reads: string[];
  sites: { ellis: PageFigures; page_now: PageFigures; page_baseline: typeof PAGE_BASELINE };
  answers: TimerAnswer[];
}

export function buildTimerWatchReport(
  plan: TimerRunPlan, reads: ReadonlyMap<string, TimerRead>, pageNow: PageFigures,
): TimerWatchReport {
  const answers = plan.timers.map((t) => answerTimer(t, plan.timers, (t.look_up && reads.get(t.look_up)) || null));
  const tally = (v: Verdict) => answers.filter((a) => a.verdict === v).length;
  const failed = plan.look_ups.filter((name) => {
    const r = reads.get(name);
    return !r || r.run_id === null || 'error' in r.output;
  });
  const siteAnswers = answers.filter((a) => a.source !== 'registry');
  return {
    counts: plan.counts,
    totals: { watched: tally('watched'), not_watched: tally('not_watched'), cannot_tell: tally('cannot_tell') },
    failed_reads: failed,
    sites: {
      ellis: { sites: plan.page_sites, unwatched: siteAnswers.filter((a) => a.verdict !== 'watched').length + plan.starter_sites },
      page_now: pageNow,
      page_baseline: PAGE_BASELINE,
    },
    answers,
  };
}
