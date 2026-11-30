/**
 * Period-bounded reads the reports need that no screen already makes (AO8.1). READ ONLY: SELECTs with bound
 * replacements, typed at the call site. Periods run from Central midnight on the start day to Central midnight after
 * the end day. No enrollment_type or tier is read.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const S = `(CAST(:start AS date)::timestamp AT TIME ZONE 'America/Chicago')`;
const E = `((CAST(:end AS date) + 1)::timestamp AT TIME ZONE 'America/Chicago')`;

/** New leads in the period on the platform's own pipeline (campaign_test leads excluded), and how many are now past new_lead. */
export async function readLeadsInPeriod(start: string, end: string): Promise<{ created: number; moved: number }> {
  const [r] = await select<{ created: number; moved: number }>(`
    SELECT COUNT(*)::int AS created, COUNT(*) FILTER (WHERE COALESCE(NULLIF(l.pipeline_stage, ''), 'new_lead') <> 'new_lead')::int AS moved
      FROM leads l WHERE COALESCE(l.source, '') <> 'campaign_test' AND l.created_at >= ${S} AND l.created_at < ${E}`, { start, end });
  return r ?? { created: 0, moved: 0 };
}

/** Members whose first paying annual or monthly subscription started in the period (a conversion to paid). */
export async function readConversions(start: string, end: string): Promise<{ annual: number; monthly: number }> {
  const [r] = await select<{ annual: number; monthly: number }>(`
    WITH first AS (SELECT DISTINCT ON (s.enrollment_id) s.enrollment_id, s.plan, s.started_at FROM subscriptions s
                    WHERE s.plan IN ('annual', 'monthly') AND s.paysimple_payment_id IS NOT NULL AND s.started_at IS NOT NULL
                    ORDER BY s.enrollment_id, s.started_at ASC)
    SELECT COUNT(*) FILTER (WHERE plan = 'annual')::int AS annual, COUNT(*) FILTER (WHERE plan = 'monthly')::int AS monthly
      FROM first WHERE started_at >= ${S} AND started_at < ${E}`, { start, end });
  return r ?? { annual: 0, monthly: 0 };
}

/** Paying subscriptions cancelled in the period. */
export async function readCancellations(start: string, end: string): Promise<number> {
  const [r] = await select<{ n: number }>(`
    SELECT COUNT(*)::int AS n FROM subscriptions s
     WHERE s.plan IN ('annual', 'monthly') AND s.paysimple_payment_id IS NOT NULL AND s.canceled_at >= ${S} AND s.canceled_at < ${E}`, { start, end });
  return r?.n ?? 0;
}

/** Enrollments withdrawn or suspended NOW. The enrollments table keeps no status-change date (production 2026-11-29:
 *  no updated_at and no withdrawn_at), so this cannot be bounded to a period; the report labels it "as of now". */
export async function readWithdrawalsNow(): Promise<{ withdrawn: number; suspended: number }> {
  const [r] = await select<{ withdrawn: number; suspended: number }>(`
    SELECT COUNT(*) FILTER (WHERE e.status::text = 'withdrawn')::int AS withdrawn, COUNT(*) FILTER (WHERE e.status::text = 'suspended')::int AS suspended
      FROM enrollments e WHERE e.status::text IN ('withdrawn', 'suspended')`, {});
  return r ?? { withdrawn: 0, suspended: 0 };
}
