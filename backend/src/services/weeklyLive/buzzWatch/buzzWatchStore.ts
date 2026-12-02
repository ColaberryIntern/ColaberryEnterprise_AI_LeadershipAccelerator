import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { BuzzResult } from '../shorts/buzzCheck';
import { MAX_ACTIVE_WATCHES, type Slot, type Watch } from './buzzWatchRules';

/**
 * weekly_live_buzz_watches (WL9.2). Every write is guarded so a rerun changes nothing:
 *  - add: ON CONFLICT (slot, topic, post_on) DO NOTHING, then read the row back.
 *  - saveResult: only if last_checked_on is not already today, so two runs in one night keep one result.
 *  - claimAlert: only if alerted_on is not already today, so a drop sends at most one email per day.
 */
const COLS = `id, slot, topic, names, queries, to_char(post_on, 'YYYY-MM-DD') AS post_on, to_char(last_checked_on, 'YYYY-MM-DD') AS last_checked_on,
  last_pass, last_reason, last_result, to_char(alerted_on, 'YYYY-MM-DD') AS alerted_on`;

export class WatchLimitError extends Error { constructor() { super(`At most ${MAX_ACTIVE_WATCHES} watches can be active at once.`); this.name = 'WatchLimitError'; } }

export async function listWatches(today: string): Promise<Watch[]> {
  return sequelize.query<Watch>(`SELECT ${COLS} FROM weekly_live_buzz_watches WHERE post_on >= :today ORDER BY post_on, slot`, { replacements: { today }, type: QueryTypes.SELECT });
}

export async function addWatch(w: { slot: Slot; topic: string; names: string[]; queries: string[]; post_on: string; created_by: string | null }, today: string): Promise<{ watch: Watch; created: boolean }> {
  return sequelize.transaction(async (transaction) => {
    // Serialize adds so two at once cannot both slip under the cap.
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('weekly_live_buzz_watches'))", { transaction });
    const existing = await sequelize.query<Watch>(`SELECT ${COLS} FROM weekly_live_buzz_watches WHERE slot = :slot AND topic = :topic AND post_on = :post_on`,
      { replacements: { slot: w.slot, topic: w.topic, post_on: w.post_on }, type: QueryTypes.SELECT, transaction });
    if (existing[0]) return { watch: existing[0], created: false };
    const active = await sequelize.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM weekly_live_buzz_watches WHERE post_on >= :today', { replacements: { today }, type: QueryTypes.SELECT, transaction });
    if (active[0].n >= MAX_ACTIVE_WATCHES) throw new WatchLimitError();
    const rows = await sequelize.query<Watch>(
      `INSERT INTO weekly_live_buzz_watches (slot, topic, names, queries, post_on, created_by)
       VALUES (:slot, :topic, CAST(:names AS jsonb), CAST(:queries AS jsonb), :post_on, :created_by)
       ON CONFLICT (slot, topic, post_on) DO NOTHING RETURNING ${COLS}`,
      { replacements: { ...w, names: JSON.stringify(w.names), queries: JSON.stringify(w.queries) }, type: QueryTypes.SELECT, transaction });
    return { watch: rows[0], created: true };
  });
}

export async function removeWatch(id: string): Promise<boolean> {
  const rows = await sequelize.query('DELETE FROM weekly_live_buzz_watches WHERE id = :id RETURNING id', { replacements: { id }, type: QueryTypes.SELECT });
  return rows.length > 0;
}

export async function dueWatches(today: string): Promise<Watch[]> {
  return sequelize.query<Watch>(
    `SELECT ${COLS} FROM weekly_live_buzz_watches WHERE post_on >= :today AND (last_checked_on IS NULL OR last_checked_on <> :today) ORDER BY post_on, slot LIMIT :max`,
    { replacements: { today, max: MAX_ACTIVE_WATCHES }, type: QueryTypes.SELECT });
}

/** True when this call stored tonight's result; false when tonight's result was already stored (a rerun). */
export async function saveResult(id: string, today: string, r: BuzzResult): Promise<boolean> {
  const rows = await sequelize.query(
    `UPDATE weekly_live_buzz_watches SET last_checked_on = :today, last_pass = :pass, last_reason = :reason, last_result = CAST(:result AS jsonb)
     WHERE id = :id AND (last_checked_on IS NULL OR last_checked_on <> :today) RETURNING id`,
    { replacements: { id, today, pass: r.pass, reason: r.reason, result: JSON.stringify(r) }, type: QueryTypes.SELECT });
  return rows.length > 0;
}

/** True for the first caller per watch per day: that caller sends the email. */
export async function claimAlert(id: string, today: string): Promise<boolean> {
  const rows = await sequelize.query(
    'UPDATE weekly_live_buzz_watches SET alerted_on = :today WHERE id = :id AND (alerted_on IS NULL OR alerted_on <> :today) RETURNING id',
    { replacements: { id, today }, type: QueryTypes.SELECT });
  return rows.length > 0;
}

/** Give the claim back when the email could not be sent, so tomorrow's run can try again. */
export async function releaseAlert(id: string, today: string): Promise<void> {
  await sequelize.query('UPDATE weekly_live_buzz_watches SET alerted_on = NULL WHERE id = :id AND alerted_on = :today', { replacements: { id, today } });
}
