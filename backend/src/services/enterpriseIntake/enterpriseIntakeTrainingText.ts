/**
 * enterpriseIntakeTrainingText - the Train questionnaire's values and how its answers read (pure, no database).
 * Kept apart from enterpriseIntakeTraining.ts (which saves them) so writtenBrief can import it without an import cycle.
 */
export const TRAIN_LEVELS = ['new', 'some', 'regular', 'mixed'] as const;
export const TRAIN_TIMINGS = ['this_month', 'next_quarter', 'later', 'not_sure'] as const;
export const TRAIN_FORMATS = ['live', 'self_paced', 'mix', 'not_sure'] as const;

export interface TrainingAnswers {
  seats: number;
  teams: string;
  level?: (typeof TRAIN_LEVELS)[number];
  goals?: string;
  timing?: (typeof TRAIN_TIMINGS)[number];
  format?: (typeof TRAIN_FORMATS)[number];
}
export type StoredTraining = TrainingAnswers | { skipped: true };

export const isAnswered = (v: unknown): v is TrainingAnswers =>
  !!v && typeof v === 'object' && typeof (v as TrainingAnswers).seats === 'number';

/** 'answered' | 'skipped' | null: where the questionnaire stands, for the page. */
export function trainingState(stored: unknown): 'answered' | 'skipped' | null {
  if (isAnswered(stored)) return 'answered';
  return stored && typeof stored === 'object' && (stored as { skipped?: unknown }).skipped === true ? 'skipped' : null;
}

const LEVEL_WORDS: Record<string, string> = { new: 'mostly new to AI', some: 'some use AI now and then', regular: 'most use AI regularly', mixed: 'a mix' };
const TIMING_WORDS: Record<string, string> = { this_month: 'this month', next_quarter: 'next quarter', later: 'later', not_sure: 'not sure yet' };
const FORMAT_WORDS: Record<string, string> = { live: 'live online sessions', self_paced: 'self-paced', mix: 'a mix of live and self-paced', not_sure: 'not sure yet' };

/** The answers as plain lines for the brief Ali and the team read. Empty when not answered. */
export function trainingBriefLines(stored: unknown): string[] {
  if (!isAnswered(stored)) return trainingState(stored) === 'skipped' ? ['Training questionnaire: skipped (to cover in the meeting)'] : [];
  const a = stored;
  return [
    'Training questionnaire:',
    `- People to train: ${a.seats}`,
    `- Teams or roles: ${a.teams}`,
    a.level ? `- Where they are with AI: ${LEVEL_WORDS[a.level] || a.level}` : '',
    a.goals ? `- What they should be able to do after: ${a.goals}` : '',
    a.timing ? `- When to start: ${TIMING_WORDS[a.timing] || a.timing}` : '',
    a.format ? `- Format: ${FORMAT_WORDS[a.format] || a.format}` : '',
  ].filter(Boolean);
}
