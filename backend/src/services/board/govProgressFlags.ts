/**
 * govProgressFlags (GP4, CC-20261205-sch1). PURE: Central-time calendar helpers for the gov progress poster, and the two
 * flags the contract record shows (never posted to Basecamp):
 *   noUpdateSince   the last activity, when there has been none for STALE_WORKING_DAYS working days (Mon-Fri, Central).
 *                   Friday → Tuesday is 2 working days (Monday, Tuesday): the flag never fires over a weekend alone.
 *   updatesPaused   the poster failed UPDATES_PAUSED_AFTER runs in a row for this contract ("Basecamp updates paused").
 */
export const STALE_WORKING_DAYS = 2;
export const UPDATES_PAUSED_AFTER = 3;
export const TZ = 'America/Chicago';

const PARTS = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' });

/** The Central calendar date (YYYY-MM-DD), weekday (0 Sun .. 6 Sat) and hour (0-23) of an instant. */
export function ctParts(at: Date): { ymd: string; weekday: number; hour: number } {
  const p = Object.fromEntries(PARTS.formatToParts(at).map((x) => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday));
  return { ymd: `${p.year}-${p.month}-${p.day}`, weekday, hour: Number(p.hour) % 24 };
}

/** Working days (Mon-Fri, Central) strictly after `from`'s Central date, up to and including `now`'s. */
export function workingDaysSince(from: Date, now: Date): number {
  const start = ctParts(from).ymd, end = ctParts(now).ymd;
  if (end <= start) return 0;
  let n = 0;
  // Walk calendar dates at Central noon (12:00 is clear of every DST jump), from the day after `start` to `end`.
  const noon = (ymd: string) => new Date(`${ymd}T18:00:00Z`);
  for (let d = new Date(noon(start).getTime() + 86_400_000); ctParts(d).ymd <= end; d = new Date(d.getTime() + 86_400_000)) {
    const wd = ctParts(d).weekday;
    if (wd >= 1 && wd <= 5) n++;
  }
  return n;
}

export interface ProgressRow { lastActivityAt: string | null; failures: number }
export interface ProgressFlags { noUpdateSince: string | null; updatesPaused: boolean }

/** The record's flags from the contract's last activity and the poster's failure streak. No activity yet → not stale. */
export function progressFlags(row: ProgressRow | null, now: Date): ProgressFlags {
  const at = row?.lastActivityAt ? new Date(row.lastActivityAt) : null;
  const stale = !!at && !Number.isNaN(at.getTime()) && workingDaysSince(at, now) >= STALE_WORKING_DAYS;
  return { noUpdateSince: stale ? at!.toISOString() : null, updatesPaused: (row?.failures ?? 0) >= UPDATES_PAUSED_AFTER };
}

/** The board's own Basecamp notes end with a visible ref marker (govProgressPoster, govAsk, intake posters): not activity. */
const BOARD_NOTE = /\bref \[?(gov-prog|gov-ask|intake-prog|intake-brief)[:\]]/i;

/**
 * CC-20261211-7558 (Ali, 2026-12-12: "I see 'No update in 2 working days' so it's not really in tune with what's really going
 * on"): the interns update the contract on its Basecamp to-do, which the platform-only activity never saw. The newest
 * comment or completed to-do on the contract's Basecamp, leaving out the board's own marked notes; null when there is none.
 */
export function basecampActivityAt(items: ReadonlyArray<{ at: string; text?: string }> | null | undefined): string | null {
  let best: string | null = null;
  for (const i of items ?? []) {
    if (!i || typeof i.at !== 'string' || Number.isNaN(Date.parse(i.at)) || BOARD_NOTE.test(String(i.text ?? ''))) continue;
    if (!best || Date.parse(i.at) > Date.parse(best)) best = i.at;
  }
  return best;
}

/** The progress row with its last activity moved up to `at` when that is newer. Pure. */
export function withActivityAt(row: ProgressRow, at: string | null): ProgressRow {
  if (!at || Number.isNaN(Date.parse(at))) return row;
  const cur = row.lastActivityAt ? Date.parse(row.lastActivityAt) : NaN;
  return Number.isNaN(cur) || Date.parse(at) > cur ? { ...row, lastActivityAt: new Date(at).toISOString() } : row;
}

/** GP4 attempt 2: the same flags for a contract that may be finished. Stale only while it is still being worked (not
 * submitted, no outcome): once it is submitted or decided, silence is expected. Paused shows either way. Shared by the
 * record (govProjectRecord) and the queue's cards (govProgressCards). */
export function liveFlags(row: ProgressRow | null, now: Date, working: boolean): ProgressFlags {
  const f = progressFlags(row, now);
  return working ? f : { ...f, noUpdateSince: null };
}
