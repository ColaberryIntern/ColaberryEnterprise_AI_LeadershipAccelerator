import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { MAX_ATTEMPTS } from './handoffRules';

/**
 * weekly_live_handoffs (WL9.4): one row per class, keyed on session_id, so a class is posted once
 * whatever runs and however often.
 *
 *  - waiting: nothing posted; the sweep may try (no recording yet, or a retryable failure).
 *  - posting: one run holds it. Claimed atomically, so two runs never both post.
 *  - sent:    the comment exists (comment_id). Never touched again.
 *  - failed:  given up, with the reason shown in Studio. Never retried automatically.
 *
 * A run that dies mid-post leaves 'posting'. That row is turned to 'failed' (never back to waiting)
 * after 45 minutes, because the comment may already exist and a second post would duplicate it.
 */
export type HandoffStatus = 'waiting' | 'posting' | 'sent' | 'failed';
export interface Handoff {
  session_id: string; recording_uuid: string | null; status: HandoffStatus; video_mode: 'attached' | 'link' | null;
  attempts: number; todo_id: string | null; comment_id: string | null; last_error: string | null; sent_at: string | null; updated_at: string;
}
export interface Candidate { id: string; title: string; session_date: string; start_time: string; end_time: string | null }

const COLS = 'session_id, recording_uuid, status, video_mode, attempts, todo_id::text AS todo_id, comment_id::text AS comment_id, last_error, sent_at, updated_at';
const q = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

export async function getHandoff(sessionId: string): Promise<Handoff | null> {
  return (await q<Handoff>(`SELECT ${COLS} FROM weekly_live_handoffs WHERE session_id = :sessionId`, { sessionId }))[0] ?? null;
}

/**
 * Weekly Live classes from the last three days that still need a handoff (no row, or waiting).
 * Weekly Live = chosen in Studio (weekly_live_plans) or given a curriculum week (weekly_live_session_weeks).
 */
export async function candidates(today: string): Promise<Candidate[]> {
  return q<Candidate>(
    `SELECT s.id, s.title, s.session_date::text AS session_date, s.start_time::text AS start_time, s.end_time::text AS end_time
       FROM live_sessions s
       LEFT JOIN weekly_live_handoffs h ON h.session_id = s.id
      WHERE s.session_date BETWEEN (CAST(:today AS DATE) - 3) AND CAST(:today AS DATE)
        AND (EXISTS (SELECT 1 FROM weekly_live_plans p WHERE p.live_session_id = s.id)
             OR EXISTS (SELECT 1 FROM weekly_live_session_weeks w WHERE w.session_id = s.id))
        AND (h.session_id IS NULL OR h.status = 'waiting')
      ORDER BY s.session_date, s.start_time
      LIMIT 10`,
    { today },
  );
}

/** Make sure the row exists (status waiting). Safe to call every sweep. */
export async function ensureRow(sessionId: string): Promise<void> {
  await sequelize.query('INSERT INTO weekly_live_handoffs (session_id) VALUES (:sessionId) ON CONFLICT (session_id) DO NOTHING', { replacements: { sessionId } });
}

/** Record why it is still waiting (no recording yet), without spending an attempt. */
export async function noteWaiting(sessionId: string, reason: string): Promise<void> {
  await sequelize.query("UPDATE weekly_live_handoffs SET last_error = :reason, updated_at = NOW() WHERE session_id = :sessionId AND status = 'waiting'", { replacements: { sessionId, reason } });
}

/** Atomically take the row for one posting attempt. False when another run has it, or it is done or out of attempts. */
export async function claim(sessionId: string, recordingUuid: string): Promise<boolean> {
  const rows = await q<{ attempts: number }>(
    `UPDATE weekly_live_handoffs SET status = 'posting', attempts = attempts + 1, recording_uuid = :recordingUuid, updated_at = NOW()
      WHERE session_id = :sessionId AND status = 'waiting' AND attempts < :max RETURNING attempts`,
    { sessionId, recordingUuid, max: MAX_ATTEMPTS },
  );
  return rows.length === 1;
}

export async function setTodo(sessionId: string, todoId: number): Promise<void> {
  await sequelize.query('UPDATE weekly_live_handoffs SET todo_id = :todoId, updated_at = NOW() WHERE session_id = :sessionId', { replacements: { sessionId, todoId } });
}

export async function markSent(sessionId: string, commentId: number, videoMode: 'attached' | 'link'): Promise<void> {
  await sequelize.query(
    "UPDATE weekly_live_handoffs SET status = 'sent', comment_id = :commentId, video_mode = :videoMode, last_error = NULL, sent_at = NOW(), updated_at = NOW() WHERE session_id = :sessionId AND status = 'posting'",
    { replacements: { sessionId, commentId, videoMode } },
  );
}

/** A failure before anything was posted: back to waiting for the next sweep, or failed once attempts are spent. */
export async function markRetry(sessionId: string, error: string): Promise<void> {
  await sequelize.query(
    `UPDATE weekly_live_handoffs SET status = CASE WHEN attempts >= :max THEN 'failed' ELSE 'waiting' END, last_error = :error, updated_at = NOW()
      WHERE session_id = :sessionId AND status = 'posting'`,
    { replacements: { sessionId, error, max: MAX_ATTEMPTS } },
  );
}

/** Stop for good, with the reason (also used when the comment POST itself failed: it may exist, so never repost). */
export async function markFailed(sessionId: string, error: string): Promise<void> {
  await sequelize.query(
    "UPDATE weekly_live_handoffs SET status = 'failed', last_error = :error, updated_at = NOW() WHERE session_id = :sessionId AND status IN ('waiting', 'posting')",
    { replacements: { sessionId, error } },
  );
}

/** A run that died mid-post: fail it, never retry it (the comment may already be on the to-do). */
export async function failStaleClaims(): Promise<number> {
  const rows = await q<{ session_id: string }>(
    `UPDATE weekly_live_handoffs SET status = 'failed', last_error = 'Interrupted while posting. Check the to-do before posting by hand.', updated_at = NOW()
      WHERE status = 'posting' AND updated_at < NOW() - INTERVAL '45 minutes' RETURNING session_id`,
  );
  return rows.length;
}
