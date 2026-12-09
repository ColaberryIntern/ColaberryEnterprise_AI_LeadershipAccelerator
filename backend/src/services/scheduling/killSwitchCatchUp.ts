/**
 * Catch-up plan for campaign messages held by the kill switch (stop-guard R2, trace 2.11).
 *
 * PURE: no I/O. Given the held rows of ONE restore, decide for each row whether it is released
 * (and at which time), expired, or dropped as a late event reminder. The restore service
 * (`killSwitchRestore.ts`) applies the decisions inside its own transaction.
 *
 * THE RULES (owner decisions D4, D5; design rule 6):
 *  - Never early: no row is released before its original time. A row still due in the future
 *    keeps that time and uses no catch-up slot; a countdown row gets max(now, original).
 *  - Pace: `perHour` sends per campaign, default 30, allowed 1..120 (120 is today's ceiling:
 *    12 scheduler passes an hour x 10 claimed per campaign, `campaignPacing.ts`). Slot k of the
 *    rows that came due during the stop is `now + k * 3600 / perHour` seconds. Never in the past.
 *  - 14-day limit: a row whose slot would land more than `maxAgeDays` after its ORIGINAL time
 *    is expired, never sent late. `maxAgeDays <= 0` disables expiry (same as `resolveMaxAgeDays`).
 *    An expired row does not use a slot.
 *  - Late event reminders: an Open House countdown row (`event_countdown`) whose event has
 *    started by its slot is dropped. Countdown rows go first and are not paced (they are timed
 *    to the event, as in schedulerService's pacing exemption). Other follow-ups are released.
 *
 * NOT HANDLED: send windows. A slot that falls outside a campaign's send window is deferred by
 * the processor to the next window opening, so a long catch-up can bunch there (bounded by the
 * processor's own per-pass and global limits). A window-aware planner is a follow-up.
 */

export const DEFAULT_CATCH_UP_PER_HOUR = 30;
export const MIN_CATCH_UP_PER_HOUR = 1;
export const MAX_CATCH_UP_PER_HOUR = 120;

export interface CatchUpRow {
  id: string;
  campaignId: string | null;
  /** The time the row was due before the stop (never a catch-up slot). */
  originalScheduledFor: Date;
  eventCountdown: boolean;
  eventStartsAt: Date | null;
}

export type CatchUpAction = 'release' | 'expire' | 'drop_late_event';

export interface CatchUpDecision {
  id: string;
  action: CatchUpAction;
  /** The new due time for a released row; the would-be slot for the others. */
  slot: Date;
}

export interface CatchUpOptions {
  now: Date;
  perHour: number;
  maxAgeDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when perHour is an integer within the allowed range. */
export function isValidPerHour(perHour: number): boolean {
  return Number.isInteger(perHour) && perHour >= MIN_CATCH_UP_PER_HOUR && perHour <= MAX_CATCH_UP_PER_HOUR;
}

function byOriginalTime(a: CatchUpRow, b: CatchUpRow): number {
  const d = a.originalScheduledFor.getTime() - b.originalScheduledFor.getTime();
  return d !== 0 ? d : a.id.localeCompare(b.id);
}

function tooOld(row: CatchUpRow, slot: Date, maxAgeDays: number): boolean {
  return maxAgeDays > 0 && slot.getTime() > row.originalScheduledFor.getTime() + maxAgeDays * DAY_MS;
}

/**
 * Plan one campaign's rows. Countdown rows first (unpaced), then drips in original order.
 * NO ROW IS EVER RELEASED BEFORE ITS ORIGINAL TIME: the hold also covers the not-yet-due rows
 * of a paused campaign (a drip due in 10 days, a T-1d reminder for an event weeks away), and
 * those keep their own time. Only rows that came due during the stop are paced.
 */
function planCampaign(rows: CatchUpRow[], opts: CatchUpOptions): CatchUpDecision[] {
  const now = opts.now.getTime();
  const intervalMs = Math.round((3600 * 1000) / opts.perHour);
  const out: CatchUpDecision[] = [];

  for (const row of rows.filter((r) => r.eventCountdown).sort(byOriginalTime)) {
    const slot = new Date(Math.max(now, row.originalScheduledFor.getTime()));
    if (row.eventStartsAt && row.eventStartsAt.getTime() <= slot.getTime()) {
      out.push({ id: row.id, action: 'drop_late_event', slot });
    } else if (tooOld(row, slot, opts.maxAgeDays)) {
      out.push({ id: row.id, action: 'expire', slot });
    } else {
      out.push({ id: row.id, action: 'release', slot });
    }
  }

  let used = 0;
  for (const row of rows.filter((r) => !r.eventCountdown).sort(byOriginalTime)) {
    const original = row.originalScheduledFor.getTime();
    // Never before its own time. A row still due in the future keeps that time (the max picks
    // it) and uses no catch-up slot; only rows that came due during the stop are paced.
    const cameDue = original <= now;
    const paced = cameDue ? now + used * intervalMs : 0;
    const slot = new Date(Math.max(paced, original));
    if (cameDue && tooOld(row, slot, opts.maxAgeDays)) {
      out.push({ id: row.id, action: 'expire', slot });
      continue;
    }
    out.push({ id: row.id, action: 'release', slot });
    if (cameDue) used += 1;
  }
  return out;
}

/**
 * Plan the catch-up. Each campaign is paced on its own. Throws RangeError for an invalid
 * perHour (the route validates first; this is the module's own contract).
 */
export function planCatchUp(rows: readonly CatchUpRow[], opts: CatchUpOptions): CatchUpDecision[] {
  if (!isValidPerHour(opts.perHour)) {
    throw new RangeError(`perHour must be an integer from ${MIN_CATCH_UP_PER_HOUR} to ${MAX_CATCH_UP_PER_HOUR}`);
  }
  const groups = new Map<string, CatchUpRow[]>();
  for (const row of rows) {
    const key = row.campaignId ?? '';
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const out: CatchUpDecision[] = [];
  for (const key of [...groups.keys()].sort()) out.push(...planCampaign(groups.get(key)!, opts));
  return out;
}
