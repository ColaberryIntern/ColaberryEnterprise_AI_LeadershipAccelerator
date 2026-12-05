/**
 * The first step after the /demo-pilot form, per engagement (Ali, 2026-12-05): the AI interview is required for Build,
 * Not sure and Guide (Guide on its own topics); Train gets a questionnaire it may skip; the meeting with Business
 * Development is at least a day after the AI interview.
 */
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { update: jest.fn() } }));
jest.mock('../enterpriseIntakeService', () => ({ voiceConfigured: () => false, callable: () => false }));
jest.mock('../../calendarService', () => ({}));
jest.mock('../../calendarTarget', () => ({ defaultCalendar: () => ({}), admissionsCalendar: () => ({}) }));
jest.mock('../../settingsService', () => ({ getTestOverrides: () => ({}) }));

import { FIRST_STEP, GUIDE_TOPICS, guideFocusLines } from '../enterpriseIntakeSteps';
import { meetingEarliest, earliestMeetingStart, INTERVIEW_GAP_MS, ScheduleRefused } from '../enterpriseIntakeSchedule';
import { saveTrainingAnswers, trainingAnswersSchema } from '../enterpriseIntakeTraining';
import { trainingBriefLines, trainingState } from '../enterpriseIntakeTrainingText';
import { engagementFrom } from '../enterpriseEngagement';

describe('first step per engagement', () => {
  it('Build, Not sure and Guide must do the AI interview; Train gets a skippable questionnaire', () => {
    expect(FIRST_STEP[engagementFrom(null, 'build')]).toEqual({ kind: 'interview', minutes: 10, required: true });
    expect(FIRST_STEP[engagementFrom(null, 'not_sure')]).toEqual({ kind: 'interview', minutes: 10, required: true });
    expect(FIRST_STEP[engagementFrom(null, 'guide')]).toEqual({ kind: 'interview', minutes: 7, required: true });
    expect(FIRST_STEP[engagementFrom(null, 'train')]).toEqual({ kind: 'questionnaire', minutes: 3, required: false });
    expect(FIRST_STEP[engagementFrom('train', 'build')].kind).toBe('questionnaire'); // the admin's choice wins
  });

  it('the Guide brief asks for headcount, teams, projects, data and sponsor', () => {
    const lines = guideFocusLines().join('\n');
    expect(GUIDE_TOPICS).toHaveLength(5);
    for (const w of ['How many employees', 'teams', 'projects', 'data and tools', 'sponsor']) expect(lines).toContain(w);
  });
});

describe('meeting at least a day after the AI interview', () => {
  const at = (s: string) => new Date(s);

  it('Monday 3 PM Central interview: earliest meeting is Tuesday 3 PM, not Tuesday 9 AM', () => {
    const done = at('2026-12-07T21:00:00Z'); // Mon 3:00 PM CST
    const e = meetingEarliest({ interviewed_at: done, interview_mode: 'now', interview_scheduled_for: null }, at('2026-12-07T22:00:00Z'));
    expect(e.getTime()).toBe(done.getTime() + INTERVIEW_GAP_MS);
    expect(e.getTime()).toBeGreaterThan(earliestMeetingStart(done).getTime());
  });

  it('Friday interview: the next business day (Monday) is already more than a day later', () => {
    const sched = at('2026-12-11T16:00:00Z'); // Fri 10:00 AM CST, scheduled
    const e = meetingEarliest({ interviewed_at: null, interview_mode: 'later', interview_scheduled_for: sched }, at('2026-12-08T15:00:00Z'));
    expect(e.toISOString()).toBe(earliestMeetingStart(sched).toISOString());
    expect(e.getTime() - sched.getTime()).toBeGreaterThanOrEqual(INTERVIEW_GAP_MS);
  });

  it('no AI interview (Train): the business day after now, no extra gap', () => {
    const now = at('2026-12-07T21:00:00Z');
    expect(meetingEarliest({ interviewed_at: null, interview_mode: null, interview_scheduled_for: null }, now).toISOString())
      .toBe(earliestMeetingStart(now).toISOString());
  });
});

describe('Train questionnaire', () => {
  const intake = (over: Record<string, unknown> = {}) => {
    const row: any = { service: 'train', engagement_override: null, train_answers: null, ...over };
    row.update = jest.fn(async (v: Record<string, unknown>) => Object.assign(row, v));
    return row;
  };
  const now = new Date('2026-12-05T18:00:00Z');

  it('saves the answers and reads them back for the brief', async () => {
    const i = intake();
    await expect(saveTrainingAnswers(i, { seats: 25, teams: ' Managers and analysts ', level: 'new', timing: 'next_quarter', format: 'mix', goals: 'Use AI safely' }, now))
      .resolves.toEqual({ state: 'answered' });
    expect(i.update).toHaveBeenCalledWith({ train_answers: { seats: 25, teams: 'Managers and analysts', level: 'new', goals: 'Use AI safely', timing: 'next_quarter', format: 'mix' }, train_answered_at: now });
    expect(trainingState(i.train_answers)).toBe('answered');
    expect(trainingBriefLines(i.train_answers).join('\n')).toContain('People to train: 25');
  });

  it('a skip is recorded once; a skip never erases answers; answering again replaces (idempotent)', async () => {
    const i = intake();
    await saveTrainingAnswers(i, { skip: true }, now);
    await saveTrainingAnswers(i, { skip: true }, now);
    expect(i.update).toHaveBeenCalledTimes(1);
    expect(trainingState(i.train_answers)).toBe('skipped');
    await saveTrainingAnswers(i, { seats: 10, teams: 'Sales' }, now);
    await expect(saveTrainingAnswers(i, { skip: true }, now)).resolves.toEqual({ state: 'answered' });
    expect(i.train_answers).toEqual({ seats: 10, teams: 'Sales' });
  });

  it('refuses a non-Train client, and malformed, empty or oversized input', async () => {
    await expect(saveTrainingAnswers(intake({ service: 'build' }), { skip: true }, now)).rejects.toBeInstanceOf(ScheduleRefused);
    for (const bad of [{}, { seats: 0, teams: 'x' }, { seats: 5, teams: '' }, { seats: 5, teams: 'x', level: 'expert' },
      { seats: 5, teams: 'x'.repeat(501) }, { seats: 5, teams: 'x', extra: 1 }, { skip: false }]) {
      expect(trainingAnswersSchema.safeParse(bad).success).toBe(false);
    }
  });
});
