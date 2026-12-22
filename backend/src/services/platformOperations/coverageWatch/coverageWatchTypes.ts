/**
 * The contract for "New since last look" on the Fleet tab and the Monday coverage email
 * (board request 3c247412, Basecamp 10624044500, Ali approved 2026-12-21).
 *
 * The Fleet tab can only say what is unwatched TODAY. These types carry what a daily snapshot
 * adds: when each gap was first seen, and what changed since a date the reader picks. The
 * frontend restates them in `frontend/src/services/platformOperationsApi.ts`; keep the two together.
 */

/** What a snapshot row records. `run` is the one marker row per day that says the snapshot happened. */
export type SnapshotItemKind = 'unwatched_timer' | 'silent_row';

/** One gap as the snapshot stores it. `key` is stable across deploys; `location` is not. */
export interface SnapshotItem {
  kind: SnapshotItemKind;
  /**
   * Identity across days. A timer's line number moves whenever unrelated lines above it move,
   * so the key is file + kind + schedule + reported name, never file:line. A silent row's key is
   * its registry agent name.
   */
  key: string;
  /** What a person calls it: the name it reports under, or the agent name. */
  label: string;
  /** `backend/src/server.ts:214` for a timer (as of that day's build); null for a registry row. */
  location: string | null;
  schedule: string | null;
}

/** The marker row's figures for one day, so a day with zero gaps is still a recorded day. */
export interface SnapshotTotals {
  timer_sites: number;
  untracked_sites: number;
  silent_rows: number;
}

/** One stored row, as the history read returns it. */
export interface SnapshotRow {
  snapshot_date: string; // YYYY-MM-DD, Central
  item_kind: SnapshotItemKind | 'run';
  item_key: string;
  label: string | null;
  location: string | null;
  schedule: string | null;
}

/** One line of the panel and the email. */
export interface CoverageChange {
  kind: SnapshotItemKind;
  key: string;
  label: string;
  location: string | null;
  schedule: string | null;
  /** The first snapshot date of the current unbroken run of days this gap has been present. */
  first_seen: string;
  /**
   * False when the day before `first_seen` has no snapshot, or `first_seen` is the first day ever
   * recorded: the gap may be older, so it is printed "on or before" rather than as a guessed date.
   */
  first_seen_exact: boolean;
}

/** One recovered gap: present at the baseline, gone in the latest snapshot. */
export interface CoverageRecovery {
  kind: SnapshotItemKind;
  key: string;
  label: string;
  location: string | null;
  /** The last snapshot date it was still present. */
  last_seen: string;
}

/** Everything "New since last look" renders, and everything the Monday email says. */
export interface CoverageNewSince {
  since: string;
  /** Newest snapshot day, or null when no snapshot has ever been taken. */
  latest_snapshot: string | null;
  /** The last snapshot strictly before `since`; recoveries are measured against it. Null if none. */
  baseline_snapshot: string | null;
  /** The first day any snapshot was recorded. Nothing before it can be known. */
  tracking_since: string | null;
  /** Calendar days from `since` to `latest_snapshot` with no snapshot recorded. */
  missing_days: string[];
  totals: SnapshotTotals | null;
  new_unwatched: CoverageChange[];
  new_silent: CoverageChange[];
  recovered: CoverageRecovery[];
}
