import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { IS_STAFF_SQL } from './staffDetection';

/* ------------------------------------------------------------------ */
/*  Cash and paying-member totals for the admin digest                  */
/*                                                                     */
/*  Summed from paysimple_charges: one row per real PaySimple charge,    */
/*  with PaySimple's own current status (see paysimpleChargeLedger-      */
/*  Service). Matched to PaySimple on 2026-12-01. This replaced an       */
/*  estimate built from subscription dates, which counted months nobody */
/*  paid for, counted one payment twice, and kept reversed payments.    */
/*                                                                     */
/*   - netCollected: collected charges, minus refunds recorded against  */
/*     a charge PaySimple still shows as collected. Staff excluded.     */
/*   - payingToday: active monthly/annual plans whose paid period is    */
/*     running AND whose latest charge was collected. One per person.   */
/*   - mrr: those plans at their recurring price (annual / 12).         */
/*                                                                     */
/*  Failure: read-only, no retry. Empty or stale ledger (no successful  */
/*  sync for 36 hours) is a ContractViolation, so the digest shows      */
/*  "Unavailable" rather than old numbers as current.                   */
/* ------------------------------------------------------------------ */

export const LEDGER_MAX_AGE_HOURS = 36;

export interface DigestCash {
  /** Dollars collected to date, net of refunds. */
  netCollected: number;
  /** People with a paid plan running today whose latest charge was collected. */
  payingToday: number;
  /** Monthly recurring revenue from those people, in dollars. */
  mrr: number;
  /** When the ledger was last refreshed from PaySimple (ISO). */
  asOf: string;
}

export const DIGEST_CASH_SQL = `
  WITH charges AS (
    SELECT c.*, ${IS_STAFF_SQL} AS staff
      FROM paysimple_charges c
      JOIN enrollments e ON e.id = c.enrollment_id
      LEFT JOIN community_members cm ON cm.enrollment_id = e.id
  ),
  plans AS (
    SELECT DISTINCT ON (lower(btrim(e.email)))
           CASE WHEN s.plan = 'annual' THEN s.amount_cents / 12.0 ELSE s.amount_cents END AS mrr_cents
      FROM subscriptions s
      JOIN enrollments e ON e.id = s.enrollment_id
      LEFT JOIN community_members cm ON cm.enrollment_id = e.id
     WHERE s.plan IN ('annual', 'monthly') AND s.status = 'active' AND s.current_period_end >= now()
       AND e.email IS NOT NULL AND NOT ${IS_STAFF_SQL}
       AND (SELECT c.collected FROM paysimple_charges c
             WHERE c.subscription_id = s.id
                OR c.paysimple_payment_id = s.paysimple_payment_id
                OR (s.paysimple_schedule_id IS NOT NULL AND c.schedule_id = s.paysimple_schedule_id)
             ORDER BY c.payment_date DESC NULLS LAST, c.paysimple_payment_id DESC
             LIMIT 1) IS TRUE
     ORDER BY lower(btrim(e.email)), s.current_period_end DESC
  )
  SELECT
    (SELECT COALESCE(SUM(amount_cents), 0) FROM charges WHERE collected AND NOT staff)::float8
      - (SELECT COALESCE(SUM(r.amount_cents), 0) FROM refunds r
          WHERE r.status = 'succeeded'
            AND r.paysimple_payment_id IN (SELECT paysimple_payment_id FROM charges WHERE collected AND NOT staff))::float8
      AS net_cents,
    (SELECT COUNT(*) FROM plans)::int AS paying_today,
    (SELECT COALESCE(SUM(mrr_cents), 0) FROM plans)::float8 AS mrr_cents,
    (SELECT COUNT(*) FROM paysimple_charges)::int AS ledger_rows,
    (SELECT MAX(last_synced_at) FROM paysimple_charges) AS synced_at`;

interface DigestCashRow {
  net_cents: number | string | null;
  paying_today: number | string | null;
  mrr_cents: number | string | null;
  ledger_rows: number | string | null;
  synced_at: string | Date | null;
}

function contractViolation(message: string): Error {
  const err = new Error(message);
  err.name = 'ContractViolation';
  return err;
}

/** Rejects a missing value instead of letting it read as $0. */
function requireNumber(value: number | string | null | undefined, field: string): number {
  const n = value === null || value === undefined || value === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) throw contractViolation(`digest cash query returned no usable ${field}`);
  return n;
}

export async function getDigestCash(nowMs: number = Date.now()): Promise<DigestCash> {
  const [row] = await sequelize.query<DigestCashRow>(DIGEST_CASH_SQL, { type: QueryTypes.SELECT });
  if (requireNumber(row?.ledger_rows, 'ledger_rows') === 0) throw contractViolation('PaySimple charge ledger is empty');
  const syncedMs = row?.synced_at ? new Date(row.synced_at).getTime() : NaN;
  if (!Number.isFinite(syncedMs) || nowMs - syncedMs > LEDGER_MAX_AGE_HOURS * 3_600_000) {
    throw contractViolation(`PaySimple charge ledger is stale (last sync ${row?.synced_at ?? 'never'})`);
  }
  return {
    netCollected: Math.round(requireNumber(row?.net_cents, 'net_cents')) / 100,
    payingToday: requireNumber(row?.paying_today, 'paying_today'),
    mrr: Math.round(requireNumber(row?.mrr_cents, 'mrr_cents')) / 100,
    asOf: new Date(syncedMs).toISOString(),
  };
}

/** Same as getDigestCash, but logs a failure and returns null so the rest of the digest sends. */
export async function getDigestCashOrNull(): Promise<DigestCash | null> {
  try {
    return await getDigestCash();
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'admin-digest',
      event: 'digest_cash_failed',
      outcome: 'failure',
      error_class: error.name,
      context: { message: error.message },
    }));
    return null;
  }
}
