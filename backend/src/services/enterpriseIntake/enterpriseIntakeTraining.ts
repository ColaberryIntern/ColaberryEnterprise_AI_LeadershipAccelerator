/**
 * enterpriseIntakeTraining - the Train questionnaire (Ali, 2026-12-05: "Create a questionnaire for Train but allow them to
 * skip it ... If they skip ... have them book their Human interview").
 *
 *   POST /api/enterprise/intake/:token/training-answers   { skip: true } | { seats, teams, level?, goals?, timing?, format? }
 *
 * Stored on the intake (train_answers JSONB, train_answered_at). Idempotent: answering again replaces the answers; a skip
 * after answers keeps the answers (a skip never erases what they told us); a skip after a skip changes nothing.
 * Only a Train client is asked; anyone else is refused with 400 (the page never shows them the questionnaire).
 * Failure modes: malformed input -> ZodError (400 at the door); a database error propagates (500 at the door).
 */
import { z } from 'zod';
import type EnterpriseIntake from '../../models/EnterpriseIntake';
import { engagementOf } from './enterpriseEngagement';
import { ScheduleRefused } from './enterpriseIntakeSchedule';
import { TRAIN_FORMATS, TRAIN_LEVELS, TRAIN_TIMINGS, TrainingAnswers, trainingState } from './enterpriseIntakeTrainingText';

const text = (max: number) => z.string().trim().max(max);

export const trainingAnswersSchema = z.union([
  z.object({ skip: z.literal(true) }).strict(),
  z.object({
    seats: z.number().int().min(1).max(100000),
    teams: text(500).min(1, 'Tell us which teams or roles'),
    level: z.enum(TRAIN_LEVELS).optional(),
    goals: text(1000).optional(),
    timing: z.enum(TRAIN_TIMINGS).optional(),
    format: z.enum(TRAIN_FORMATS).optional(),
  }).strict(),
]);
export type TrainingAnswersInput = z.infer<typeof trainingAnswersSchema>;

export async function saveTrainingAnswers(intake: EnterpriseIntake, raw: unknown, now = new Date()): Promise<{ state: 'answered' | 'skipped' }> {
  if (engagementOf(intake) !== 'train') throw new ScheduleRefused('not_training', 'This step is only for training requests.', 400);
  const input = trainingAnswersSchema.parse(raw);
  if ('skip' in input) {
    if (trainingState(intake.train_answers) === 'answered') return { state: 'answered' };
    if (trainingState(intake.train_answers) !== 'skipped') await intake.update({ train_answers: { skipped: true }, train_answered_at: now });
    return { state: 'skipped' };
  }
  const answers: TrainingAnswers = { seats: input.seats, teams: input.teams };
  if (input.level) answers.level = input.level;
  if (input.goals) answers.goals = input.goals;
  if (input.timing) answers.timing = input.timing;
  if (input.format) answers.format = input.format;
  await intake.update({ train_answers: answers, train_answered_at: now });
  return { state: 'answered' };
}

