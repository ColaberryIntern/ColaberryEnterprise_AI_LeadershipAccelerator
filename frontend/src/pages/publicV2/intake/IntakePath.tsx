import React from 'react';
import type { IntakeEngagement } from './intakeModel';

/**
 * IntakePath - the four steps from here to the meeting (v2, 2026-11-21), with where they are.
 *
 * Ali: AI interview, their own research if they have it, then "we do our research, you, your
 * industry, trends, news, updates, AI etc.. Draft options based on potential ROI", then the
 * human meeting, which always comes after the AI interview.
 *
 * 2026-12-05: worded per engagement. Guide's interview is about 7 minutes and leads to a team build plan; Train has a
 * short questionnaire it may skip instead of an interview, and leads to a training plan. Every path ends in the meeting.
 */
export type StepState = 'done' | 'current' | 'next';

export interface PathState {
  interview: StepState;
  theirResearch: StepState;
  ourResearch: StepState;
  meeting: StepState;
  /** Short notes under a step, such as the booked time. */
  notes?: Partial<Record<'interview' | 'theirResearch' | 'ourResearch' | 'meeting', string>>;
}

type StepKey = keyof Omit<PathState, 'notes'>;

const MEETING = { key: 'meeting' as const, title: 'Meet with Business Development, 30 minutes' };

export function stepsFor(engagement: IntakeEngagement): Array<{ key: StepKey; title: string; body: string }> {
  if (engagement === 'train') {
    return [
      { key: 'interview', title: 'A few training questions, about 3 minutes', body: 'Optional. Who to train and what for. Or skip and cover it in the meeting.' },
      { key: 'theirResearch', title: 'Your own documents, if you have them', body: 'Optional. A skills survey, a training policy, anything we should know.' },
      { key: 'ourResearch', title: 'Your draft training plan', body: 'Seats, teams and a learning path for your people, ready for the meeting.' },
      { ...MEETING, body: 'On Google Meet. Every training plan starts with this conversation.' },
    ];
  }
  const guide = engagement === 'guide';
  return [
    { key: 'interview', title: `Your AI interview, about ${guide ? 7 : 10} minutes`, body: 'Required. Now, or at a time you pick. Typed, or we call you.' },
    { key: 'theirResearch', title: 'Your own research, if you have it', body: 'Optional. Add documents you already have and we build on them.' },
    guide
      ? { key: 'ourResearch', title: 'Your team’s draft build plan', body: 'Who takes part, the projects ranked by value, and how SYNAPSE runs the work.' }
      : { key: 'ourResearch', title: 'Our research and your options', body: 'You, your industry, its trends and news, and where AI fits. Pilot options ranked by potential return.' },
    { ...MEETING, body: 'On Google Meet, at least a day after your AI interview, so the homework is done.' },
  ];
}

const MARK: Record<StepState, string> = { done: 'Done', current: 'Now', next: 'Next' };

export function IntakePath({ state, engagement = 'build' }: { state: PathState; engagement?: IntakeEngagement }): React.ReactElement {
  return (
    <ol className="cbv2-dpi__path" aria-label={engagement === 'train' ? 'Your path to a training plan' : 'Your path to a pilot'} data-testid="intake-path">
      {stepsFor(engagement).map((s, n) => (
        <li key={s.key} className={`cbv2-dpi__step cbv2-dpi__step--${state[s.key]}`} aria-current={state[s.key] === 'current' ? 'step' : undefined}>
          <b aria-hidden="true">{state[s.key] === 'done' ? '✓' : n + 1}</b>
          <p>
            <strong>{s.title}</strong>
            <span>{s.body}</span>
            {state.notes?.[s.key] ? <em>{state.notes[s.key]}</em> : null}
          </p>
          <span className="cbv2-sr-only">{MARK[state[s.key]]}</span>
        </li>
      ))}
    </ol>
  );
}

export default IntakePath;
