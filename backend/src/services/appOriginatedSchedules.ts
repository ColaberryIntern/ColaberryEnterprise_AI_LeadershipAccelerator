/**
 * APP-ORIGINATED PAYSIMPLE SCHEDULES - the standing schedules our own application created,
 * and the individual payments it recorded.
 *
 * This is the scope-by-origin rule applied to schedules. `paysimpleChargeRules.ts` states
 * it for charges: a payment belongs to a member only when our app recorded its id, or it
 * was made on a PaySimple schedule our app recorded. Never by amount, never by email -
 * `docs/PAYSIMPLE_PAYMENT_SYNC.md` records a dry run that matched on email and would have
 * marked 46 people paid against 1 real membership.
 *
 * The same rule, inverted, is the only honest way to say which cash on the merchant
 * account is the LEGACY book: it is the cash our app did not originate. The merchant
 * account is shared, so without this split the "Legacy DA subscription book" revenue line
 * quietly includes current membership payments the panel already counts on their own line.
 *
 * THE BUG THIS FILE SHIPPED WITH, AND WHY ONE TABLE IS NOT ENOUGH
 * --------------------------------------------------------------
 * The first version read only `subscriptions.paysimple_schedule_id`. That column is
 * CLEARED when our own app suspends a schedule - `subscriptionScheduleService.ts` runs
 * `UPDATE subscriptions SET paysimple_schedule_id = NULL` right after the suspend call, by
 * design, so our book never points at a schedule the gateway has stopped. Every membership
 * we ever cancelled therefore fell out of the app set and was scored as legacy.
 *
 * Measured 2026-12-08: the old query returned 9 ids where 14 were provably ours. The five
 * it could not see had collected $1,444, all of it inside the three-month window behind the
 * `legacy_da` revenue line, overstating that line by $481/month - membership money counted
 * twice, the exact error this module exists to prevent.
 *
 * `paysimple_charges` is the second source because it is app-scoped by definition: its
 * `enrollment_id` is NOT NULL, so a row exists only for a charge our app tied to a member,
 * and it keeps `schedule_id` after the subscription stops pointing at it.
 *
 * WHY link_source IS FILTERED, AND NOT JUST ANY CHARGE ROW
 * -------------------------------------------------------
 * A row in `paysimple_charges` proves our app linked ONE CHARGE to a member. It does not
 * prove our app created the standing schedule that charge sat on, and the difference is
 * not hypothetical. Schedule 3988812 bills $250 monthly - the legacy DA price - and
 * collected six times; exactly one of those six was linked, through
 * `enrollments.paysimple_payment_id`. Treating that as proof of origin would move a legacy
 * customer's entire schedule into the membership column.
 *
 * So the schedule set takes only charges linked through a SUBSCRIPTION row, which is our
 * app's own standing billing record: `link_source IN ('schedule', 'subscription')`. The
 * five cancelled memberships all qualify. 3988812 does not. The single enrollment payment
 * on it is still ours and is handled where it belongs, by `appOriginatedPaymentIds()`,
 * which excludes one payment instead of a whole schedule.
 *
 * WHAT NEITHER SOURCE CAN SEE
 * ---------------------------
 * A schedule our app created that NEVER COLLECTED and whose subscription was then
 * cancelled leaves no charge row and no schedule id, so it is unprovable from our data.
 * Two are known - 4511909 and 4511911, both $199 membership, found only by their position
 * in the contiguous block the app minted. They are revenue-neutral, because a schedule
 * that never collected adds nothing to any cash figure. They are NOT safe to ignore for
 * the zombie question, which is about failures rather than cash: both were graded as legacy
 * and spared only because they had two failures where the rule asks for three. Deliberately
 * not patched by guessing at an id range - the range is a coincidence of when the app
 * started writing schedules, not a fact about ownership, and a rule that guesses is the
 * rule that marked 46 people paid.
 */

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { loadLinks } from './paysimpleChargeLedgerService';

/**
 * Every PaySimple schedule id our app provably created: the ones `subscriptions` still
 * records, plus the ones only `paysimple_charges` still remembers through a subscription
 * link.
 *
 * Returns a Set of strings because PaySimple reports schedule ids as numbers on payments
 * and our columns may hold either, and a mixed-type comparison is how a scope check
 * silently matches nothing. Throws rather than returning an empty set on a query failure:
 * an empty set would make every legacy figure include our own charges with no sign that
 * the lookup had failed.
 */
export async function appOriginatedScheduleIds(): Promise<Set<string>> {
  const rows = await sequelize.query<{ schedule_id: string }>(
    `SELECT DISTINCT schedule_id FROM (
       SELECT TRIM(paysimple_schedule_id::text) AS schedule_id
         FROM subscriptions
        WHERE paysimple_schedule_id IS NOT NULL
       UNION
       SELECT TRIM(schedule_id::text) AS schedule_id
         FROM paysimple_charges
        WHERE schedule_id IS NOT NULL
          AND link_source IN ('schedule', 'subscription')
     ) ids
      WHERE schedule_id NOT IN ('', '0')`,
    { type: QueryTypes.SELECT },
  );
  return new Set(rows.map((r) => String(r.schedule_id).trim()));
}

/**
 * Every individual PaySimple payment id our app recorded, whatever schedule it sat on.
 *
 * Needed because the schedule set cannot be the whole rule. A charge our app recorded on
 * a schedule it did not create is still our charge, and counting it in the legacy book
 * double-counts it against the panel line that already has it.
 *
 * Reuses `loadLinks()` rather than issuing its own SQL: that query is the existing single
 * definition of "a payment id our app recorded" - subscriptions, enrollments, open-house
 * deposit credits and manual links - and a second copy here would drift from it silently.
 * Throws on failure, for the same reason as above.
 */
export async function appOriginatedPaymentIds(): Promise<Set<string>> {
  const links = await loadLinks();
  const out = new Set<string>();
  for (const link of links) {
    if (link.kind !== 'payment') continue;
    const id = String(link.id ?? '').trim();
    if (id !== '' && id !== '0') out.add(id);
  }
  return out;
}
