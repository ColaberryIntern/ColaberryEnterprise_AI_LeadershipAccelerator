/**
 * Auto-pacing: how many sends one scheduler pass may make for a campaign, so a day's emails are
 * spread across the send window instead of going out in a burst (2026-12-07, session
 * CC-20261125-k4vd).
 *
 * The bug this fixes: the scheduler CLAIMS its batch (status pending -> processing) before it
 * asks how many are left. The old count looked at 'pending' only, so when the rest of the day
 * fit in one claim the count read 0 and the pass fell back to max_leads_per_cycle. The first
 * Red Carpet morning sent 5 emails 5 minutes apart, then the last 10 about a minute apart.
 * Counting 'processing' too means the rows this pass is holding still count as "left today".
 *
 * Failure: the count is the caller's DB read; if it throws, the caller falls back to
 * max_leads_per_cycle (the old behavior), logged. No retries here: the next pass recomputes.
 */

/** Statuses that are still "to be sent today": waiting, or claimed by a pass right now. */
export const REMAINING_STATUSES = ['pending', 'processing'] as const;

export const SCHEDULER_PASSES_PER_HOUR = 12; // the scheduler runs every 5 minutes

export interface PacingInput {
  /** Emails still to send today for this campaign (pending + processing). */
  remainingToday: number;
  /** Minutes left before the campaign's send window closes today. */
  minutesRemaining: number;
  /** settings.max_leads_per_cycle (default 10). */
  fallback: number;
}

/**
 * Pure rule. Nothing left, or under an hour left in the window: allow the fallback so the day
 * can finish. Otherwise spread the remaining emails evenly over the passes left today, at
 * least one per pass (same formula as before; only the count feeding it changed).
 */
export function pacedLimit({ remainingToday, minutesRemaining, fallback }: PacingInput): number {
  const cap = Math.max(1, Math.floor(fallback) || 10);
  if (!(remainingToday > 0)) return cap;
  if (!(minutesRemaining > 60)) return cap;
  const targetPerHour = Math.ceil(remainingToday / (minutesRemaining / 60));
  return Math.max(1, Math.ceil(targetPerHour / SCHEDULER_PASSES_PER_HOUR));
}

/** Minutes from `nowLocal` (a wall-clock Date in the campaign's zone) to "HH:MM" end, floored at 0. */
export function minutesUntil(nowLocal: Date, sendEnd: string): number {
  const [h, m] = String(sendEnd || '17:00').split(':').map(Number);
  const end = (Number.isFinite(h) ? h : 17) * 60 + (Number.isFinite(m) ? m : 0);
  return Math.max(0, end - (nowLocal.getHours() * 60 + nowLocal.getMinutes()));
}
