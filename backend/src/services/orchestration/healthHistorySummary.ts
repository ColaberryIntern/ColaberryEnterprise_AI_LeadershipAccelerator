/**
 * healthHistorySummary: pure logic behind the read-only "Orchestration Health agent" panel.
 *
 * It answers the three questions in step 2 of the platform domain's capability
 * (orchestration_health_watch), from Quincy Nkwain Ninying's 14 Nov run log:
 *   1. Is the latest snapshot under 5 minutes old?   -> `latest_age_minutes`, `is_fresh`
 *   2. Are there gaps in the history?                 -> `gaps`
 *   3. What is the current status and when did it last change? -> `current_status`, `status_since`
 *
 * No I/O here, so it is unit-tested directly. The loader that feeds it lives in
 * healthAgentView.ts.
 */

/** The agent's cron is every 5 minutes (agentRegistrySeed: '*\/5 * * * *'). */
export const EXPECTED_INTERVAL_MINUTES = 5;

/**
 * A gap is a spacing between two snapshots longer than twice the interval. One late run
 * (5 to 10 minutes) is scheduler jitter, not a gap; two runs missing in a row is.
 */
export const GAP_THRESHOLD_MINUTES = EXPECTED_INTERVAL_MINUTES * 2;

export interface SnapshotPoint {
  scan_timestamp: Date | string;
  status: string;
  health_score: number | null;
}

export interface HistoryGap {
  from: string;          // ISO time of the snapshot before the gap
  to: string;            // ISO time of the snapshot after the gap
  minutes: number;       // whole minutes between them
}

export interface HistorySummary {
  window_hours: number;
  snapshot_count: number;
  expected_count: number;
  latest_at: string | null;
  latest_age_minutes: number | null;
  is_fresh: boolean;
  current_status: string | null;
  /** When the current status began, as far back as the window shows. Null when no data. */
  status_since: string | null;
  /** True when the status has not changed inside the window, so `status_since` is a lower bound. */
  status_since_is_window_start: boolean;
  gaps: HistoryGap[];
}

const MS_PER_MIN = 60_000;

function toMs(t: Date | string): number {
  return (t instanceof Date ? t : new Date(t)).getTime();
}

/**
 * Summarise a window of snapshots. Order of the input does not matter; invalid timestamps
 * are dropped rather than guessed at.
 */
export function summarizeHealthHistory(
  snapshots: readonly SnapshotPoint[],
  now: Date,
  windowHours: number,
): HistorySummary {
  const pts = snapshots
    .map((s) => ({ ...s, ms: toMs(s.scan_timestamp) }))
    .filter((s) => Number.isFinite(s.ms))
    .sort((a, b) => a.ms - b.ms);

  const expected = Math.floor((windowHours * 60) / EXPECTED_INTERVAL_MINUTES);
  const empty: HistorySummary = {
    window_hours: windowHours,
    snapshot_count: 0,
    expected_count: expected,
    latest_at: null,
    latest_age_minutes: null,
    is_fresh: false,
    current_status: null,
    status_since: null,
    status_since_is_window_start: false,
    gaps: [],
  };
  if (pts.length === 0) return empty;

  const latest = pts[pts.length - 1];
  const ageMin = Math.max(0, Math.floor((now.getTime() - latest.ms) / MS_PER_MIN));

  const gaps: HistoryGap[] = [];
  for (let i = 1; i < pts.length; i++) {
    const minutes = Math.floor((pts[i].ms - pts[i - 1].ms) / MS_PER_MIN);
    if (minutes > GAP_THRESHOLD_MINUTES) {
      gaps.push({ from: new Date(pts[i - 1].ms).toISOString(), to: new Date(pts[i].ms).toISOString(), minutes });
    }
  }
  // A silence AFTER the last snapshot is a gap too: it is the one that matters most right now.
  if (ageMin > GAP_THRESHOLD_MINUTES) {
    gaps.push({ from: new Date(latest.ms).toISOString(), to: now.toISOString(), minutes: ageMin });
  }

  // Walk back from the newest point while the status is unchanged.
  let start = pts.length - 1;
  while (start > 0 && pts[start - 1].status === latest.status) start--;

  return {
    window_hours: windowHours,
    snapshot_count: pts.length,
    expected_count: expected,
    latest_at: new Date(latest.ms).toISOString(),
    latest_age_minutes: ageMin,
    is_fresh: ageMin < EXPECTED_INTERVAL_MINUTES,
    current_status: latest.status,
    status_since: new Date(pts[start].ms).toISOString(),
    status_since_is_window_start: start === 0,
    gaps,
  };
}
