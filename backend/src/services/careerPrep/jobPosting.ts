import { sequelize } from '../../config/database';
import { questionsFromJd } from './jdQuestions';
import type { LlmCall } from './careerPrepLlm';

/**
 * Career Prep: add a job posting to an interview that was saved without one (2026-12-22 usage findings: only 2
 * of 8 interviews had a posting, so most practice used the generic bank). The posting is saved, then its
 * questions are written the way addInterview writes them (jdQuestions, grounded on the posting alone).
 *
 *   ownership   the row must be this student's; anything else is NotFoundError (existence never leaks).
 *   idempotent  the same posting again, on a row that already has questions, changes nothing and makes
 *               no model call. A new posting replaces the old one and its questions.
 *   failure     a failed model call keeps the saved posting and returns questions: null, the same contract
 *               as addInterview; the student can paste it again to retry. No automatic retry.
 */
export class PostingNotFoundError extends Error { constructor() { super('not found'); this.name = 'NotFoundError'; } }

type Row = { role: string; type: string; jd_text: string | null; questions: string[] | null };

export async function setJobPosting(enrollmentId: string, interviewId: string, jdText: string, call?: LlmCall): Promise<{ questions: string[] | null; unchanged: boolean }> {
  const jd = jdText.trim();
  const [rows] = await sequelize.query('SELECT role, type, jd_text, questions FROM career_interviews WHERE id = :id AND enrollment_id = :e',
    { replacements: { id: interviewId, e: enrollmentId } });
  const row = (rows as Row[])[0];
  if (!row) throw new PostingNotFoundError();
  if (row.jd_text?.trim() === jd && row.questions && row.questions.length) return { questions: row.questions, unchanged: true };
  await sequelize.query('UPDATE career_interviews SET jd_text = :jd, questions = NULL WHERE id = :id AND enrollment_id = :e',
    { replacements: { jd, id: interviewId, e: enrollmentId } });
  const questions = await questionsFromJd(jd, row.role, row.type, call);
  if (questions) {
    await sequelize.query('UPDATE career_interviews SET questions = CAST(:q AS JSONB) WHERE id = :id AND enrollment_id = :e',
      { replacements: { q: JSON.stringify(questions), id: interviewId, e: enrollmentId } });
  }
  return { questions, unchanged: false };
}
