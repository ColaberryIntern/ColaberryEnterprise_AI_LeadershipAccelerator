/**
 * The Open House precedence rule, extracted from schedulerService.ts (Ali, 2026-11-18: the Open
 * House takes PRECEDENCE): any other campaign's touch that would land within 24 hours of a
 * countdown touch, sent or due, waits until 24 hours after it.
 *
 * Fix (Ali, 2026-12-04, "Fix all three in one PR"): the rule also caught the follow-up of the
 * SAME Open House. The Dec 3 thank-you emails, due 10:00 AM Dec 4, were pushed to about 3 PM
 * because the 6 PM Dec 3 reminder for that same event counted as a "competing" touch. A
 * follow-up row (metadata.event_followup) now ignores countdown touches for its own
 * event_session_id. Countdown touches for ANY other Open House (the next one) still hold it.
 *
 * Failure mode: if the lookup fails the action is held for one hour (fail closed, as before):
 * an unreadable answer is not permission to send.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { countdownYieldUntil } from './openHouseBrain';

/** One hour, the retry delay when the countdown lookup itself fails. */
export const PRECEDENCE_READ_FAIL_RETRY_MS = 60 * 60 * 1000;

/**
 * Countdown touches within 24 hours either side of now for one lead. :ownSession, when set,
 * excludes the countdown of the Open House this action is the follow-up of.
 */
export const NEAR_COUNTDOWN_TOUCHES_SQL = `SELECT COALESCE(sent_at, scheduled_for) AS at FROM scheduled_emails
  WHERE lead_id = :leadId AND (metadata->>'event_countdown') = 'true'
    AND status IN ('pending', 'processing', 'sent')
    AND COALESCE(sent_at, scheduled_for) BETWEEN NOW() - INTERVAL '24 hours' AND NOW() + INTERVAL '24 hours'
    AND (CAST(:ownSession AS text) IS NULL OR COALESCE(metadata->>'event_session_id', '') <> CAST(:ownSession AS text))`;

export interface PrecedenceAction { lead_id: number | string | null; metadata?: Record<string, any> | null }

/** The Open House this action follows up, or null when it is not an Open House follow-up. */
export function ownFollowupSession(metadata: Record<string, any> | null | undefined): string | null {
  if (!metadata || metadata.event_followup !== true) return null;
  const sid = metadata.event_session_id;
  return typeof sid === 'string' && sid.trim() ? sid.trim() : null;
}

type QueryFn = (sql: string, opts: { replacements: Record<string, unknown>; type: QueryTypes.SELECT }) => Promise<Array<{ at: Date | string }>>;
const defaultQuery: QueryFn = (sql, opts) => sequelize.query<{ at: Date }>(sql, opts) as Promise<Array<{ at: Date }>>;

/**
 * When this (non-countdown) action may go out, or null when it may go now. Callers skip
 * countdown actions themselves. Never throws.
 */
export async function openHousePrecedenceUntil(action: PrecedenceAction, deps: { query?: QueryFn; now?: () => number } = {}): Promise<Date | null> {
  const query = deps.query ?? defaultQuery;
  const now = deps.now ?? Date.now;
  let near: Array<{ at: Date | string }>;
  try {
    near = await query(NEAR_COUNTDOWN_TOUCHES_SQL, {
      replacements: { leadId: action.lead_id, ownSession: ownFollowupSession(action.metadata) },
      type: QueryTypes.SELECT,
    });
  } catch (err: any) {
    console.warn(`[Scheduler] Open House precedence read failed for lead ${action.lead_id}: ${err?.message}`);
    return new Date(now() + PRECEDENCE_READ_FAIL_RETRY_MS);
  }
  return countdownYieldUntil(near.map((r) => new Date(r.at)));
}
