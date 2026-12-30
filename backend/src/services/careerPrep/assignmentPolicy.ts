import { centralDate } from './readiness';

/**
 * Career Prep job simulations, Release 2 (Ali 2026-12-30): the assignment is PART OF THE PREPARATION PROCESS, not a
 * role perk. "If they are preparing for an interview more than 3 days out then add this. Ask them how many hours they
 * will be preparing and then we can create it based on that. If they aren't going to spend a lot of time studying then
 * we don't need to produce this."
 *
 * PURE. The rule, in one place:
 *   ask       the hours question is asked when a day-by-day plan is built for a dated interview more than
 *             MIN_DAYS_OUT Central calendar days away (asksHours). Practice interviews have no date: never asked.
 *   none      fewer than MIN_HOURS hours: no assignment.
 *   short     MIN_HOURS up to FULL_HOURS - 1: the simulation's shortSet (five questions for the FDE simulation).
 *   full      FULL_HOURS or more: every question.
 * The thresholds are the assumptions logged with R2 (5 and 10 hours); change them here and nowhere else.
 */
export const MIN_DAYS_OUT = 3;
export const MIN_HOURS = 5;
export const FULL_HOURS = 10;
export type AssignmentScope = 'short' | 'full';

/** Whole Central calendar days from `now` to the interview (0 = today). Steps by date, so DST never shifts it. */
export function daysOut(startsAt: Date, now: Date): number {
  return Math.round((Date.parse(`${centralDate(startsAt)}T12:00:00Z`) - Date.parse(`${centralDate(now)}T12:00:00Z`)) / 86_400_000);
}

/** Whether building this plan should first ask how many hours the student will prepare. */
export function asksHours(kind: string, startsAt: Date | null, now: Date): boolean {
  return kind === 'days' && startsAt !== null && daysOut(startsAt, now) > MIN_DAYS_OUT;
}

/** The assignment a plan earns, or null. `madeAt` is when the plan was built (the "days out" is judged then). */
export function scopeFor(plan: { kind: string; prepHours: number | null; madeAt: Date }, startsAt: Date | null): AssignmentScope | null {
  if (plan.prepHours === null || !asksHours(plan.kind, startsAt, plan.madeAt)) return null;
  if (plan.prepHours >= FULL_HOURS) return 'full';
  return plan.prepHours >= MIN_HOURS ? 'short' : null;
}

/** The wider of two scopes (two plans, or a plan and a hand assignment): full beats short beats none. */
export function widest(a: AssignmentScope | null, b: AssignmentScope | null): AssignmentScope | null {
  return a === 'full' || b === 'full' ? 'full' : a ?? b;
}
