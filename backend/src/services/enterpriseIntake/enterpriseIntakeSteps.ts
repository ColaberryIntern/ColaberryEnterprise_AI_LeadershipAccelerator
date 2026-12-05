/**
 * enterpriseIntakeSteps - the first step after the /demo-pilot form, per engagement (Ali, 2026-12-05).
 *
 * Ali: "A - make it mandatory for Build, Not sure and Guide. Create a questionnaire for Train but allow them to skip it.
 * ... If they skip the Train AI interview then have them book their Human interview. You must have a human interview
 * setup."
 *
 *   build (and not_sure, which engagementFrom reads as build)  the AI interview, required, about 10 minutes
 *   guide                                                       the AI interview, required, about 7 minutes, on its own topics
 *   train                                                       a short questionnaire, about 3 minutes, may be skipped
 *
 * Every engagement then books the meeting with Business Development; the page never reaches "done" without one.
 *
 * The Guide topics ride in the opening brief the interviewer already reads (enterpriseIntakeService.writtenBrief), typed
 * and by phone alike. The interviewer itself (delivery/projectIntake, shared with AI Flotation and the internship intake)
 * is not forked: its own contract says the doors must stay one interview.
 *
 * Pure: no database, no I/O. Failure modes: none here; saving answers lives in enterpriseIntakeTraining.ts.
 */
import type { Engagement } from './enterpriseEngagement';

export interface FirstStep {
  kind: 'interview' | 'questionnaire';
  minutes: number;
  required: boolean;
}

export const FIRST_STEP: Record<Engagement, FirstStep> = {
  build: { kind: 'interview', minutes: 10, required: true },
  guide: { kind: 'interview', minutes: 7, required: true },
  train: { kind: 'questionnaire', minutes: 3, required: false },
};

/** What a Guide interview covers (Ali, 2026-12-05: employee count, teams, the projects they want, a defined plan). */
export const GUIDE_TOPICS: readonly string[] = [
  'How many employees would take part, and which teams or departments',
  'Where those people are with AI today',
  'Three to five projects we would like our people to build',
  'What data and tools those teams can use, and anything that is off-limits',
  'When we want results, and who sponsors this on our side',
];

/** The lines added to the opening brief of a Guide interview, so the interviewer covers the plan, not one process. */
export function guideFocusLines(): string[] {
  return [
    'What I want this interview to cover: our own people will build AI solutions, with Colaberry leading the work.',
    ...GUIDE_TOPICS.map((t) => `- ${t}`),
  ];
}
