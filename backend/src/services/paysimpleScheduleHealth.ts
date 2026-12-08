/**
 * PAYSIMPLE SCHEDULE HEALTH - which standing schedules are still collecting, and which
 * are being charged every month while collecting nothing.
 *
 * WHY THIS EXISTS
 * ---------------
 * Measured read-only against the processor on 2026-12-08 for C10.10, scoped by origin to
 * the legacy book (see `appOriginatedSchedules.ts`): it collected $145,090 over the twelve
 * complete months to 30 November 2026 while ATTEMPTING $372,131 to do it. **61% of every
 * attempted dollar failed**, and the rate has not improved in any month of that year.
 *
 * The figures a day earlier were $146,534 of $326,276, a 55% failure rate. Both halves of
 * that moved for the same reason, and the reason is worth keeping: the earlier read did not
 * recognize `ReverseNSF` (see the status sets below), so $45,855 of bounced bank drafts
 * counted as neither collected nor failed, and the origin rule was claiming five cancelled
 * memberships as legacy. The book is no worse than it was. It was always this bad.
 *
 * The failures are not spread evenly, and that is the whole finding. Over the six
 * complete months to 30 November, of 138 legacy schedules with any activity:
 *
 *   - 51 collected every time and failed nothing      ($50,508 collected, $0 failed)
 *   - 21 collected sometimes and failed sometimes     ($18,563 collected, $14,818 failed)
 *   - 49 collected NOTHING and are still being billed ($0 collected, $72,894 failed)
 *   - 17 collected nothing but spared the tests below ($0 collected, $7,007 failed)
 *
 * Those 49 are 36% of the book and produce 77% of all failed dollars. Nobody cancels a
 * schedule when a customer stops paying, so the billed base is far larger than the paying
 * base. This module names that group so it can be suspended.
 *
 * WHAT A "ZOMBIE" IS, AND WHY THE TEST IS DELIBERATELY STRICT
 * ----------------------------------------------------------
 * Suspending a schedule stops asking a real person for money. Getting it wrong on a
 * paying customer is lost revenue, so every one of these must hold:
 *
 *   1. Nothing collected in the window. Not "less", not "late" - nothing.
 *   2. No refund, reversal or void in the window either. Money that moved and came back
 *      still means a live payment relationship, so it disqualifies.
 *   3. At least MIN_FAILURES genuine failures. One decline is a bad card, not a zombie.
 *   4. Activity began at least MIN_AGE_DAYS ago, so a schedule set up last month whose
 *      first charges bounced is never swept up in a bulk pass.
 *   5. Still being charged inside RECENT_DAYS. The point of suspending is to stop a
 *      draw that is still happening; a schedule that stopped on its own needs nothing.
 *
 * Anything that fails a test is reported WITH THE REASON rather than dropped, because a
 * silent exclusion is indistinguishable from a bug.
 *
 * WHAT THE 23 SPARED SCHEDULES TURNED OUT TO BE (read 2026-12-08)
 * --------------------------------------------------------------
 * Every one of the 23 was read charge by charge against the processor, and its live
 * `ScheduleStatus` read too. The strictness paid for itself twice over:
 *
 *   - 15 needed nothing at all. 14 were already Suspended at PaySimple and 1 Expired.
 *     Rule 5 had caught them: "already stopped" was literally true.
 *   -  8 were still Active. 5 of those had never collected a cent across six to
 *      fourteen consecutive bounces and are zombies once `reversensf` is read as the
 *      failure it is. 3 had collected before - three, three and two payments - and stay
 *      spared: a customer who paid and then stopped is a retention question, not a
 *      billing cleanup, and `suspendable()` still refuses them on rule 1.
 *   -  2 of the 23 were not legacy at all. 4511909 and 4511911 bill $199, the current
 *      membership price, in the contiguous block our own app minted. They were graded as
 *      legacy because `appOriginatedSchedules.ts` could not see them; see that file. Both
 *      collected nothing and both are already Suspended, so nothing was done to them -
 *      but had rules 3 and 4 been one notch looser, this pass would have suspended two
 *      members' schedules on the strength of a scoping bug.
 *
 * NOT DECIDED HERE
 * ----------------
 * This module classifies. It does not call PaySimple and it does not suspend anything -
 * see `scripts/paysimpleScheduleAudit.ts` (read) and `scripts/suspendZombieSchedules.ts`
 * (write, which re-reads each schedule's live state before touching it).
 *
 * @see paysimpleChargeRules.ts - the scope-by-origin rule for LINKING a charge to a member.
 *      That rule does not apply here: this module is about the schedule's own collection
 *      history at the processor, which is the same question whoever the payer is.
 */

import { isCollectedStatus } from './paysimpleChargeRules';

/**
 * Statuses that mean the gateway tried and got nothing.
 *
 * `reversensf` was added 2026-12-08 after reading every raw status the account actually
 * emits. It is the single largest status this set was missing: 191 charges worth $55,290
 * over the sweep, a third as many as all other failures combined. It is a bank draft
 * reversed for insufficient funds - a bounce - and the account's own history proves it:
 * schedule 3247540 reports the same monthly $250 bounce as `Returned` through February
 * and as `ReverseNSF` from March onward, and four schedules carry nothing but
 * `ReverseNSF` for thirteen and fourteen consecutive months with no collection between
 * them. Before this, a bounce reported under that name landed in `otherCount` and BLOCKED
 * the zombie verdict, which is why 9 of the 23 spared schedules were spared.
 */
export const FAILED_STATUSES = new Set([
  'failed', 'declined', 'decline', 'returned', 'rejected', 'chargeback', 'error',
  'reversensf',
]);

/**
 * Statuses that mean money moved and then came back. Not a failure and not a
 * collection, but proof of a live payment relationship, so it blocks a zombie verdict.
 *
 * `refundsettled` joined on the same 2026-12-08 read: 22 charges, $5,983. A settled
 * refund is money that arrived and was sent back, which is exactly what this set is for.
 */
export const RETURNED_STATUSES = new Set([
  'refunded', 'partiallyrefunded', 'reversed', 'voided', 'void', 'refundsettled',
]);

export function isFailedStatus(status: string | null | undefined): boolean {
  return FAILED_STATUSES.has(String(status ?? '').trim().toLowerCase());
}

export function isReturnedStatus(status: string | null | undefined): boolean {
  return RETURNED_STATUSES.has(String(status ?? '').trim().toLowerCase());
}

/** One charge, reduced to the four fields health depends on. */
export interface SchedulePayment {
  /** PaySimple's RecurringScheduleId, already normalized; null means a one-off charge. */
  scheduleId: string | null;
  status: string;
  /** Dollars, as PaySimple reports Amount. */
  amount: number;
  /** ISO timestamp. A payment with no readable date cannot be placed in a window. */
  paymentDate: string | null | undefined;
}

export type ScheduleVerdict = 'healthy' | 'intermittent' | 'zombie' | 'inconclusive';

export interface ScheduleHealth {
  scheduleId: string;
  verdict: ScheduleVerdict;
  collectedCount: number;
  collectedDollars: number;
  failedCount: number;
  failedDollars: number;
  returnedCount: number;
  /** Charges in neither set: pending, in process, and anything PaySimple adds later. */
  otherCount: number;
  firstActivity: string;
  lastActivity: string;
  lastCollectedAt: string | null;
  /** Empty when the schedule is eligible to suspend. Every reason it is not, otherwise. */
  blockedBy: string[];
}

export interface ZombieThresholds {
  /** Genuine failures required before a schedule can be called dead. */
  minFailures: number;
  /** A schedule's activity must start at least this long ago. */
  minAgeDays: number;
  /** A schedule must have been charged within this many days to be worth suspending. */
  recentDays: number;
}

export const DEFAULT_THRESHOLDS: ZombieThresholds = {
  minFailures: 3,
  minAgeDays: 120,
  recentDays: 45,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parses a payment date, returning null rather than NaN for anything unreadable. */
function parseDate(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Groups charges by schedule and grades each one.
 *
 * Deterministic: same input, same output, including the order of the returned array
 * (by schedule id, so two runs diff cleanly). Charges with no schedule id are one-off
 * payments and are ignored - there is no schedule to suspend.
 *
 * `windowStart`/`windowEnd` bound which charges count. A charge with an unreadable date
 * is counted in `undatedCharges` and excluded from every verdict, because a charge that
 * cannot be placed in time cannot support "collected nothing in six months".
 */
export function classifySchedules(
  payments: SchedulePayment[],
  opts: {
    windowStart: Date;
    windowEnd: Date;
    nowMs: number;
    thresholds?: ZombieThresholds;
  },
): { schedules: ScheduleHealth[]; undatedCharges: number; ignoredOneOffs: number } {
  const th = opts.thresholds ?? DEFAULT_THRESHOLDS;
  const startMs = opts.windowStart.getTime();
  const endMs = opts.windowEnd.getTime();

  interface Acc {
    collectedCount: number; collectedDollars: number;
    failedCount: number; failedDollars: number;
    returnedCount: number; otherCount: number;
    firstMs: number; lastMs: number; lastCollectedMs: number | null;
  }
  const byId = new Map<string, Acc>();
  let undatedCharges = 0;
  let ignoredOneOffs = 0;

  for (const p of payments) {
    if (!p.scheduleId) { ignoredOneOffs++; continue; }
    const ms = parseDate(p.paymentDate);
    if (ms === null) { undatedCharges++; continue; }
    if (ms < startMs || ms > endMs) continue;

    let acc = byId.get(p.scheduleId);
    if (!acc) {
      acc = {
        collectedCount: 0, collectedDollars: 0, failedCount: 0, failedDollars: 0,
        returnedCount: 0, otherCount: 0, firstMs: ms, lastMs: ms, lastCollectedMs: null,
      };
      byId.set(p.scheduleId, acc);
    }
    if (ms < acc.firstMs) acc.firstMs = ms;
    if (ms > acc.lastMs) acc.lastMs = ms;

    const amount = Number.isFinite(p.amount) ? p.amount : 0;
    if (isCollectedStatus(p.status)) {
      acc.collectedCount++;
      acc.collectedDollars += amount;
      if (acc.lastCollectedMs === null || ms > acc.lastCollectedMs) acc.lastCollectedMs = ms;
    } else if (isFailedStatus(p.status)) {
      acc.failedCount++;
      acc.failedDollars += amount;
    } else if (isReturnedStatus(p.status)) {
      acc.returnedCount++;
    } else {
      acc.otherCount++;
    }
  }

  const schedules: ScheduleHealth[] = [];
  for (const [scheduleId, a] of byId) {
    const blockedBy: string[] = [];
    if (a.collectedCount > 0) {
      blockedBy.push(`collected ${a.collectedCount} charge(s) worth $${a.collectedDollars.toFixed(2)}`);
    }
    if (a.returnedCount > 0) {
      blockedBy.push(`${a.returnedCount} refunded/reversed/voided charge(s): money moved`);
    }
    // Pending and in-process charges, and any status PaySimple adds that this module does
    // not know, block the verdict. A charge still in flight might yet settle, and
    // suspending the schedule under it would cancel money that was arriving. Waiting one
    // more month costs a few failed retries; suspending a paying member costs the member.
    if (a.otherCount > 0) {
      blockedBy.push(`${a.otherCount} charge(s) pending or in an unrecognized status`);
    }
    if (a.failedCount < th.minFailures) {
      blockedBy.push(`only ${a.failedCount} failure(s), needs ${th.minFailures}`);
    }
    const ageDays = (opts.nowMs - a.firstMs) / DAY_MS;
    if (ageDays < th.minAgeDays) {
      blockedBy.push(`first activity only ${Math.floor(ageDays)} days ago, needs ${th.minAgeDays}`);
    }
    const sinceLastDays = (opts.nowMs - a.lastMs) / DAY_MS;
    if (sinceLastDays > th.recentDays) {
      blockedBy.push(`last charged ${Math.floor(sinceLastDays)} days ago, already stopped`);
    }

    let verdict: ScheduleVerdict;
    if (blockedBy.length === 0) verdict = 'zombie';
    else if (a.collectedCount > 0 && a.failedCount === 0) verdict = 'healthy';
    else if (a.collectedCount > 0) verdict = 'intermittent';
    else verdict = 'inconclusive';

    schedules.push({
      scheduleId,
      verdict,
      collectedCount: a.collectedCount,
      collectedDollars: round2(a.collectedDollars),
      failedCount: a.failedCount,
      failedDollars: round2(a.failedDollars),
      returnedCount: a.returnedCount,
      otherCount: a.otherCount,
      firstActivity: new Date(a.firstMs).toISOString(),
      lastActivity: new Date(a.lastMs).toISOString(),
      lastCollectedAt: a.lastCollectedMs === null ? null : new Date(a.lastCollectedMs).toISOString(),
      blockedBy,
    });
  }

  schedules.sort((x, y) => x.scheduleId.localeCompare(y.scheduleId));
  return { schedules, undatedCharges, ignoredOneOffs };
}

/** The schedules safe to suspend: zombies only, in stable order. */
export function suspendable(schedules: ScheduleHealth[]): ScheduleHealth[] {
  return schedules.filter((s) => s.verdict === 'zombie');
}

export interface MonthTotal {
  /** `YYYY-MM`. */
  month: string;
  collectedDollars: number;
  collectedCount: number;
  failedDollars: number;
  failedCount: number;
}

/**
 * Collected and failed dollars per calendar month, for the revenue figure the cost panel
 * carries. Months with no activity are omitted rather than reported as zero, so a caller
 * cannot mistake "we did not look" for "nothing came in".
 *
 * Counts every charge in range whether or not it belongs to a schedule, because the
 * question is how much cash the book produced.
 */
export function monthlyTotals(
  payments: SchedulePayment[],
  opts: { windowStart: Date; windowEnd: Date },
): MonthTotal[] {
  const startMs = opts.windowStart.getTime();
  const endMs = opts.windowEnd.getTime();
  const byMonth = new Map<string, MonthTotal>();

  for (const p of payments) {
    const ms = parseDate(p.paymentDate);
    if (ms === null || ms < startMs || ms > endMs) continue;
    const d = new Date(ms);
    const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    let row = byMonth.get(month);
    if (!row) {
      row = { month, collectedDollars: 0, collectedCount: 0, failedDollars: 0, failedCount: 0 };
      byMonth.set(month, row);
    }
    const amount = Number.isFinite(p.amount) ? p.amount : 0;
    if (isCollectedStatus(p.status)) {
      row.collectedCount++;
      row.collectedDollars += amount;
    } else if (isFailedStatus(p.status)) {
      row.failedCount++;
      row.failedDollars += amount;
    }
  }

  const out = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  for (const r of out) {
    r.collectedDollars = round2(r.collectedDollars);
    r.failedDollars = round2(r.failedDollars);
  }
  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
