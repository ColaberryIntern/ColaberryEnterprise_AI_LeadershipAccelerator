import { QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { answerEscalation, postAsInstructor } from '../../liveChat/liveChatService';

/**
 * Answering from the Live tab (WL5.3).
 *
 *  - A chat escalation (the class assistant could not answer a question asked in the chat) goes through the
 *    existing answer flow, answerEscalation: one of its options or a typed answer, posted to the class chat
 *    as a reply to the public message that asked it. The asker already asked in public; nothing new is revealed.
 *  - A private question (asked from the check-in page, seen only by staff) is answered with postAsInstructor:
 *    the question and the answer are posted under Ali's name, never with who asked. "Answered out loud"
 *    closes it without posting.
 *
 * Idempotency: a private question is claimed by inserting its id into weekly_live_question_answers (primary
 * key) before anything is posted, so a double click or a second tab posts once and gets 409. If the post
 * fails, the claim is removed so answering again works (compensating action). Escalations already resolve
 * atomically in resolveEscalation (only a pending row moves).
 */
export class QuestionError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message); this.name = 'QuestionError'; }
}

export async function answerPrivateQuestion(sessionId: string, questionId: string, input: { text?: string; outLoud?: boolean; by: string }): Promise<{ posted: boolean }> {
  const text = (input.text || '').trim();
  if (!text && !input.outLoud) throw new QuestionError(400, 'Type an answer, or mark it answered out loud', 'invalid');
  const [qRow] = await sequelize.query<{ content: string }>('SELECT content FROM session_guest_questions WHERE id = :qid AND session_id = :sid',
    { replacements: { qid: questionId, sid: sessionId }, type: QueryTypes.SELECT });
  if (!qRow) throw new QuestionError(404, 'Not found', 'not_found');
  const claimed = await sequelize.query<{ question_id: string }>(
    `INSERT INTO weekly_live_question_answers (question_id, session_id, answer, answered_by, answered_at) VALUES (:qid, :sid, :answer, :by, NOW())
     ON CONFLICT (question_id) DO NOTHING RETURNING question_id`,
    { replacements: { qid: questionId, sid: sessionId, answer: text || '(answered out loud)', by: input.by }, type: QueryTypes.SELECT });
  if (!claimed.length) throw new QuestionError(409, 'Already answered', 'already_answered');
  if (!text) return { posted: false };
  try {
    return await postAsInstructor(sessionId, text, qRow.content);
  } catch (e) {
    await sequelize.query('DELETE FROM weekly_live_question_answers WHERE question_id = :qid', { replacements: { qid: questionId } });
    throw e;
  }
}

/** The existing flow, unchanged: `choice` is an option index (0-2) or 'skip'; `text` wins over `choice`. */
export function answerChatEscalation(sessionId: string, escalationId: string, input: { choice?: number | 'skip'; text?: string }): Promise<{ posted: boolean }> {
  return answerEscalation(sessionId, escalationId, input.choice, input.text);
}
