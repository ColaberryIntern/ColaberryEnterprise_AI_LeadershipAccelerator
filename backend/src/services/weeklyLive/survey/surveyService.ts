import { getBroadcast } from '../../sessionLiveStateService';
import { findGuest, countGuests } from '../../sessionGuestStore';
import { verifyGuestPass } from '../../sessionGuestService';
import { buildPrompt, cleanAnswer, groupAnswers, surveyKpis, SURVEY_LIMITS, type SurveyKpis, type SurveyWord } from './surveyRules';
import * as store from './surveyStore';

/**
 * Live class survey (WL5.6): a guest answers the open question on screen; the deck reads the live word
 * chart, the KPIs and the prompt. Answers are accepted only while that survey is on screen and open.
 */
export class SurveyError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = 'SurveyError'; }
}

/** A guest's answer to the survey on screen. Idempotent: the same answer again leaves one row, unchanged. */
export async function answerAsGuest(sessionId: string, pass: string | undefined, key: string, raw: string): Promise<{ text: string }> {
  const gid = verifyGuestPass(pass, sessionId);
  const guest = gid ? await findGuest(sessionId, gid) : null;
  if (!guest) throw new SurveyError(401, 'Please join again');
  const bc = await getBroadcast(sessionId);
  const q = bc?.phase === 'question' ? bc.question : null;
  if (!q || q.kind !== 'survey' || q.key !== key) throw new SurveyError(409, 'That question is no longer open');
  if (q.theater && q.theater.state !== 'voting') throw new SurveyError(409, 'Answers are closed for this question');
  const c = cleanAnswer(raw);
  if (!c.ok) throw new SurveyError(400, c.message);
  await store.upsertAnswer(sessionId, key, guest.id, c.text, c.norm);
  return { text: c.text };
}

export interface SurveyResults { key: string; question: string; words: SurveyWord[]; kpis: SurveyKpis; prompt: string }

/** What the deck shows: the top words (no names), the KPIs, and a prompt built only from those words. */
export async function surveyResults(sessionId: string, key: string, now = new Date()): Promise<SurveyResults> {
  const [head, rows, checkedIn] = await Promise.all([store.getSurvey(sessionId, key), store.listAnswers(sessionId, key), countGuests(sessionId)]);
  const words = groupAnswers(rows).slice(0, SURVEY_LIMITS.shown);
  const question = head?.question ?? '';
  return { key, question, words, kpis: surveyKpis(rows, checkedIn, head?.opened_at ?? null, now), prompt: buildPrompt(question, words, head?.ask ?? '') };
}
