import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';

/**
 * Synapse Connect daily model spend (SC3.4, R0_DESIGN_NOTE.md section 8, M0 decision C6: $10 a day, then the matcher).
 *
 * Every Connect model call goes through getInstrumentedOpenAI with a workflow_id starting "synapse_connect", which writes
 * an ai_events row with cost_usd. Today's spend is the sum of those rows since midnight Central. A successful row with
 * no cost (a model utils/aiCost.ts does not price) counts at the caller's reservation, so an unpriced model can never
 * spend past the cap unseen. Failed calls count at their recorded cost, usually none.
 *
 * Failure modes: a query error propagates to the caller, which treats "spend unknown" as "cap reached" (fail closed on
 * cost) and falls back to the matcher. No retry here: the visitor is waiting and the matcher is always available.
 */

export const DEFAULT_DAILY_USD = 10;
export const WORKFLOW_PREFIX = 'synapse_connect';
/** LIKE pattern for the prefix; underscores escaped, since LIKE reads a bare _ as any character. */
export const WORKFLOW_LIKE = `${WORKFLOW_PREFIX.replace(/_/g, '\\_')}%`;

/** The cap from SYNAPSE_CONNECT_DAILY_USD; a missing, non-numeric, zero or negative value means the $10 default. */
export function dailyCapUsd(raw: string | undefined = process.env.SYNAPSE_CONNECT_DAILY_USD): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DAILY_USD;
}

/** Midnight in Central for the day containing :now, as a timestamptz (handles the daylight saving shift). */
export const SPEND_SQL = `
  SELECT COALESCE(SUM(CASE
           WHEN cost_usd IS NOT NULL THEN cost_usd
           WHEN outcome = 'success' THEN :reserve
           ELSE 0 END), 0)::float8 AS spent
  FROM ai_events
  WHERE workflow_id LIKE :prefix
    AND created_at >= (date_trunc('day', CAST(:now AS timestamptz) AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago')
    AND created_at <= CAST(:now AS timestamptz)`;

export async function spentTodayUsd(reserveUsd: number, now: Date = new Date()): Promise<number> {
  const rows = await sequelize.query<{ spent: number | string }>(SPEND_SQL, {
    type: QueryTypes.SELECT,
    replacements: { reserve: reserveUsd, prefix: WORKFLOW_LIKE, now: now.toISOString() },
  });
  const spent = Number(rows[0]?.spent ?? 0);
  if (!Number.isFinite(spent)) throw new TypeError('connectSpend: ai_events spend is not a number');
  return spent;
}
