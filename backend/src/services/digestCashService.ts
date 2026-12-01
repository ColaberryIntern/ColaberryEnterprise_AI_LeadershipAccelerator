import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { COLLECTED_CTE, PAYING_MEMBERS_CTE, collectedCentsFor } from './marketing/payingMembersSql';

/* ------------------------------------------------------------------ */
/*  Cash and paying-member totals for the admin digest                  */
/*                                                                     */
/*  Uses the shared SQL in payingMembersSql (the ad profitability       */
/*  report's definitions), not getDashboardStats:                       */
/*   - enrollments.amount_paid keeps only the LATEST charge, and that   */
/*     total does not subtract refunds.                                 */
/*   - a paid enrollment does not mean the paid period is still running.*/
/*                                                                     */
/*  Estimate, not a ledger: autopay renewals are inferred from each     */
/*  subscription's dates. It is not reconciled to PaySimple here.       */
/*                                                                     */
/*  Failure: read-only, no retry. On any error the digest still sends   */
/*  and these tiles read "Unavailable"; they never fall back to the     */
/*  getDashboardStats figures. The next scheduled digest tries again.   */
/* ------------------------------------------------------------------ */

export interface DigestCash {
  /** Dollars collected to date, net of refunds. */
  netCollected: number;
  /** People with a paid annual/monthly period running today, staff excluded. */
  payingToday: number;
  /** Monthly recurring revenue from those people, in dollars. */
  mrr: number;
}

export const DIGEST_CASH_SQL = `
  WITH ${PAYING_MEMBERS_CTE},
  ${COLLECTED_CTE},
  people AS (
    SELECT email FROM terms
    UNION SELECT email FROM paid_enrollment
    UNION SELECT email FROM deposits
    UNION SELECT email FROM refunded
  )
  SELECT
    (SELECT COALESCE(SUM(${collectedCentsFor('p.email')}), 0) FROM people p)::float8 AS net_cents,
    (SELECT COUNT(*) FROM paying)::int AS paying_today,
    (SELECT COALESCE(SUM(mrr), 0) FROM paying)::float8 AS mrr`;

interface DigestCashRow {
  net_cents: number | string | null;
  paying_today: number | string | null;
  mrr: number | string | null;
}

/** Rejects a missing value instead of letting it read as $0. */
function requireNumber(value: number | string | null | undefined, field: string): number {
  const n = value === null || value === undefined || value === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) {
    const err = new Error(`digest cash query returned no usable ${field}`);
    err.name = 'ContractViolation';
    throw err;
  }
  return n;
}

export async function getDigestCash(): Promise<DigestCash> {
  const [row] = await sequelize.query<DigestCashRow>(DIGEST_CASH_SQL, { type: QueryTypes.SELECT });
  return {
    netCollected: Math.round(requireNumber(row?.net_cents, 'net_cents')) / 100,
    payingToday: requireNumber(row?.paying_today, 'paying_today'),
    mrr: Math.round(requireNumber(row?.mrr, 'mrr') * 100) / 100,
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
