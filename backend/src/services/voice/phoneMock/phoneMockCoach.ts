/**
 * Career Prep phone mock interview (beta): after the call, the transcript is saved for the student and
 * a short written coaching note per question is generated. NO score and NO observation is written:
 * whether answer content may count toward skill numbers is the owner's open call in Career Prep.
 *
 * The note follows Career Prep's coaching rules (careerPrep/coraService.ts COACHING_RULES): no outcome
 * promises, no invented numbers, nothing about voice, accent or any personal trait. One model call, the
 * Career Prep chat helper's own timeout, no retry; a failure stores { unavailable: true } and the student
 * still has the transcript. Never throws.
 */
import { careerPrepChat, type LlmCall } from '../../careerPrep/careerPrepLlm';
import { COACHING_RULES } from '../../careerPrep/coraService';
import * as store from './phoneMockStore';

export const COACH_PROMPT_VERSION = 'cp-phone-mock-coach-v1';
const SYSTEM = `You coach adults after a PRACTICE job interview done by phone with an AI interviewer.
You get the questions and the call transcript (Agent = interviewer, Caller = the student).
For each question, write ONE coaching note of at most 2 short sentences: one thing that worked and one concrete thing to try next time, based only on what the student actually said. If the student did not answer a question, say so kindly and suggest how to start an answer.
Never give a score, grade, rating, number or percentage. Never comment on voice, accent, pace of speech, or any personal trait.
${COACHING_RULES}
Reply with JSON only: {"notes":[{"question":"...","note":"..."}]}`;

export interface CoachNote { question: string; note: string }
export type Coaching = { notes: CoachNote[] } | { unavailable: true };

/** Parse and clean the model's reply: the questions are ours (never the model's), notes are bounded, digits refused. */
export function parseCoaching(raw: string | null, questions: readonly string[]): Coaching {
  if (!raw) return { unavailable: true };
  try {
    const j = JSON.parse(raw.replace(/^```(json)?|```$/g, '').trim()) as { notes?: Array<{ note?: unknown }> };
    const notes = questions.map((q, i) => ({ question: q, note: typeof j.notes?.[i]?.note === 'string' ? (j.notes[i].note as string).replace(/\s+/g, ' ').trim().slice(0, 400) : '' }));
    if (notes.some((n) => !n.note || /\d/.test(n.note))) return { unavailable: true };
    return { notes };
  } catch {
    return { unavailable: true }; // not JSON: the student still has the transcript
  }
}

/** The call reached a terminal state: clear the number, and fail a mock that never produced a transcript. Never throws. */
export async function onMockCallEnded(callId: string, log: (l: Record<string, unknown>) => void = () => undefined): Promise<void> {
  try {
    await store.callEnded(callId, await store.callState(callId));
  } catch (e) {
    log({ level: 'error', event: 'voice_phone_mock_end_failed', outcome: 'failure', error_class: (e as { name?: string })?.name || 'DatabaseError', call_id: callId });
  }
}

/** The relay hands over the transcript when the session ends. Not a phone mock call = nothing happens. */
export async function onMockTranscript(callId: string, transcript: string, call: LlmCall = careerPrepChat, log: (l: Record<string, unknown>) => void = () => undefined): Promise<void> {
  try {
    const row = await store.saveTranscript(callId, transcript);
    if (!row) return;
    const user = `QUESTIONS:\n${row.questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n\nTRANSCRIPT:\n${transcript.slice(0, 12_000)}`;
    const coaching = parseCoaching(await call(COACH_PROMPT_VERSION, SYSTEM, user, 900, { timeoutMs: 30_000, maxRetries: 0 }), row.questions);
    await store.saveCoaching(row.id, coaching);
    log({ level: 'info', event: 'voice_phone_mock_coached', outcome: 'unavailable' in coaching ? 'partial' : 'success', call_id: callId });
  } catch (e) {
    log({ level: 'error', event: 'voice_phone_mock_coach_failed', outcome: 'failure', error_class: (e as { name?: string })?.name || 'Error', call_id: callId });
  }
}
