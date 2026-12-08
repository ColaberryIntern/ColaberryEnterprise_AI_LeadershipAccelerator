/**
 * APP-ORIGINATED PAYSIMPLE SCHEDULES - the standing schedules our own application created.
 *
 * This is the scope-by-origin rule applied to schedules. `paysimpleChargeRules.ts` states
 * it for charges: a payment belongs to a member only when our app recorded its id, or it
 * was made on a PaySimple schedule our app recorded. Never by amount, never by email -
 * `docs/PAYSIMPLE_PAYMENT_SYNC.md` records a dry run that matched on email and would have
 * marked 46 people paid against 1 real membership.
 *
 * The same rule, inverted, is the only honest way to say which cash on the merchant
 * account is the LEGACY book: it is the cash on schedules our app did not create. The
 * merchant account is shared, so without this split the "Legacy DA subscription book"
 * revenue line would quietly include current membership payments that the panel already
 * counts on their own line.
 *
 * Measured 2026-12-07: nine schedules. Every one is in the 4511xxx range, created when the
 * app began writing schedules; the legacy book sits in the 3xxxxxx-4xxxxxx range below it.
 */

import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';

/**
 * Every PaySimple schedule id our `subscriptions` table records.
 *
 * Returns a Set of strings because PaySimple reports schedule ids as numbers on payments
 * and our column may hold either, and a mixed-type comparison is how a scope check
 * silently matches nothing. Throws rather than returning an empty set on a query failure:
 * an empty set would make every legacy figure include our own charges with no sign that
 * the lookup had failed.
 */
export async function appOriginatedScheduleIds(): Promise<Set<string>> {
  const rows = await sequelize.query<{ schedule_id: string }>(
    `SELECT DISTINCT paysimple_schedule_id::text AS schedule_id
       FROM subscriptions
      WHERE paysimple_schedule_id IS NOT NULL
        AND TRIM(paysimple_schedule_id::text) NOT IN ('', '0')`,
    { type: QueryTypes.SELECT },
  );
  return new Set(rows.map((r) => String(r.schedule_id).trim()));
}
