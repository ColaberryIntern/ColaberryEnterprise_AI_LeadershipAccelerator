import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import type { AnswerRow } from './surveyRules';

/**
 * Live class survey storage (WL5.6).
 *  - weekly_live_surveys: when a survey question first went on screen. The key (session, question) is the
 *    claim, so the deck re-broadcasting the slide never moves the clock.
 *  - weekly_live_survey_answers: one row per guest per question. A guest editing their answer updates the
 *    same row (the chart grows and shrinks); `changes` counts only edits that changed the grouping key.
 * Reads never return guest ids or names: the screen shows words and counts only.
 */
const q = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) => sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

/** First broadcast of a survey slide: record the question and the clock. Later broadcasts change nothing. */
export async function markOpened(sessionId: string, key: string, question: string, ask: string): Promise<void> {
  await sequelize.query(
    `INSERT INTO weekly_live_surveys (session_id, poll_key, question, ask) VALUES (:sessionId, :key, :question, :ask)
     ON CONFLICT (session_id, poll_key) DO NOTHING`,
    { replacements: { sessionId, key, question: question.slice(0, 200), ask: ask.slice(0, 300) } },
  );
}

export interface SurveyHead { question: string; ask: string; opened_at: Date }
export async function getSurvey(sessionId: string, key: string): Promise<SurveyHead | null> {
  const [r] = await q<SurveyHead>(`SELECT question, ask, opened_at FROM weekly_live_surveys WHERE session_id = :sessionId AND poll_key = :key`, { sessionId, key });
  return r ? { ...r, opened_at: new Date(r.opened_at) } : null;
}

/** Insert or edit this guest's answer. Safe to repeat: the same answer twice changes nothing but updated_at. */
export async function upsertAnswer(sessionId: string, key: string, guestId: string, text: string, norm: string): Promise<void> {
  await sequelize.query(
    `INSERT INTO weekly_live_survey_answers (session_id, poll_key, guest_id, answer_text, answer_norm)
       VALUES (:sessionId, :key, :guestId, :text, :norm)
     ON CONFLICT (session_id, poll_key, guest_id) DO UPDATE SET
       changes = weekly_live_survey_answers.changes + CASE WHEN weekly_live_survey_answers.answer_norm = EXCLUDED.answer_norm THEN 0 ELSE 1 END,
       answer_text = EXCLUDED.answer_text, answer_norm = EXCLUDED.answer_norm, updated_at = NOW()`,
    { replacements: { sessionId, key, guestId, text, norm } },
  );
}

export async function myAnswer(sessionId: string, key: string, guestId: string): Promise<string | null> {
  const [r] = await q<{ answer_text: string }>(
    `SELECT answer_text FROM weekly_live_survey_answers WHERE session_id = :sessionId AND poll_key = :key AND guest_id = :guestId`,
    { sessionId, key, guestId },
  );
  return r ? r.answer_text : null;
}

/** Every answer to one question, without who gave it. */
export async function listAnswers(sessionId: string, key: string): Promise<AnswerRow[]> {
  return q<AnswerRow>(
    `SELECT answer_norm AS norm, first_at, updated_at, changes FROM weekly_live_survey_answers WHERE session_id = :sessionId AND poll_key = :key`,
    { sessionId, key },
  );
}
