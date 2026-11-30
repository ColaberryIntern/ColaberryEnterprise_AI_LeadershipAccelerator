/**
 * Career Prep phone mock interview (beta): what the AI interviewer says. Fixed in code and versioned by
 * id, like the test profile: no published agent version is involved, and a change here is a new id.
 *
 * Rules: the greeting says it is an AI, that no audio is recorded and a transcript is kept (M1, 2026-11-29: no recording, the
 * disclosure on every call). One question at a time, in order, from the student's own interview; no
 * judgment of the answer during the call (feedback comes afterwards, in writing); never comments on
 * voice, accent or any protected trait; never promises an outcome. The safety suffix every live call
 * ends with is appended by the caller (liveProfile pattern).
 */
import type { VoiceProfile } from '../engines/voiceProfiles';
import { SAFETY_SUFFIX } from '../profiles/versionContent';

export const INTERVIEWER_VERSION = 'cp-phone-mock-v1';
export const MAX_QUESTIONS = 5;
export const MIN_QUESTIONS = 3;
const MAX_QUESTION_CHARS = 300;

/** Used when the student's interview has fewer than MIN_QUESTIONS of its own. */
export const FALLBACK_QUESTIONS: readonly string[] = [
  'Tell me about yourself and what brings you to this role.',
  'Describe a project you are proud of and the part you personally played.',
  'Tell me about a time something went wrong at work and what you did about it.',
  'How do you decide what to work on first when everything feels urgent?',
  'Why do you want this role, and what would you want to learn in your first three months?',
];

/** The questions for one call: the student's own first (cleaned, de-duplicated), topped up from the fallback. */
export function pickQuestions(own: readonly unknown[] | null | undefined): string[] {
  const clean = (q: unknown): string | null => {
    if (typeof q !== 'string') return null;
    // Questions are student-supplied (from their job description): no placeholders, links or long digit runs
    // (numbers, codes) reach the voice; the agent has no tools and the safety suffix treats them as data.
    const t = q.replace(/https?:\/\/\S+|www\.\S+/gi, ' ').replace(/\d{4,}/g, ' ').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
    return t.length >= 8 ? t.slice(0, MAX_QUESTION_CHARS) : null;
  };
  const out: string[] = [];
  for (const q of own ?? []) { const c = clean(q); if (c && !out.includes(c)) out.push(c); if (out.length === MAX_QUESTIONS) return out; }
  for (const q of FALLBACK_QUESTIONS) {
    if (out.length >= MIN_QUESTIONS) break;
    if (!out.includes(q)) out.push(q);
  }
  return out;
}

export function interviewerProfile(questions: readonly string[], firstName: string | null): VoiceProfile {
  const name = firstName && /^[A-Za-z][A-Za-z' -]{0,30}$/.test(firstName) ? firstName : null;
  const greeting = `Hi${name ? ` ${name}` : ''}, this is Colaberry's AI interview coach. I'm an AI, not a person. No audio is recorded; a written transcript is kept for your feedback. This is a practice interview with ${questions.length} questions. Ready for the first one?`;
  const system = [
    "You are Colaberry's AI interview coach running a short PRACTICE job interview by phone. You are an AI and you say so if asked; never claim to be human.",
    'Speak in short, natural sentences. No lists, no markdown, no URLs read aloud.',
    `Ask these questions in this order, exactly one at a time, and wait for the full answer before the next:`,
    ...questions.map((q, i) => `${i + 1}. ${q}`),
    'After each answer, say one brief neutral acknowledgment (for example "Thank you." or "Got it.") and ask the next question. You may ask ONE short follow-up if an answer was very short or unclear.',
    'Do not grade, score or critique answers during the call; the student gets written feedback afterwards. Never comment on their voice, accent, speaking style, or any personal trait.',
    'Never promise a job, an interview, a placement, a referral or a salary. Never say you booked, submitted or changed anything.',
    'If they ask to repeat a question, repeat it. If they ask to skip, move on. If they want to stop, thank them and say goodbye.',
    'After the last answer, thank them, tell them their written feedback will be in their Career Prep room shortly, and say goodbye.',
  ].join('\n');
  return { versionId: INTERVIEWER_VERSION, greeting, system: `${system}\n\n${SAFETY_SUFFIX}`, language: 'en-US' };
}
