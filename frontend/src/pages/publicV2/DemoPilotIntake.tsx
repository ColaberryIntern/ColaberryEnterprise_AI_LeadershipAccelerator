import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IntakeStatus, Meeting, SharedFile, getIntakeStatus } from '../../services/enterpriseIntakeApi';
import { formatHours, hoursPerYear } from './demoPilotModel';
import IntakePurpose from './intake/IntakePurpose';
import IntakePath, { PathState } from './intake/IntakePath';
import InterviewPlan, { aiWhenText } from './intake/InterviewPlan';
import MeetingPicker from './intake/MeetingPicker';
import ResearchUpload from './intake/ResearchUpload';
import InterviewRunner from './intake/InterviewRunner';
import TrainingQuestions from './intake/TrainingQuestions';
import { engagementOrBuild, whenLabel } from './intake/intakeModel';
import './demoPilotIntake.css';

/**
 * DemoPilotIntake - what /demo-pilot shows once the form is in.
 *
 * W28 (Ali, 2026-11-20): their own time figure, then an AI interview.
 * v2 (Ali, 2026-11-21): make the interview's purpose clear, let them upload research, show our research as a step, let
 * them do the AI interview now or later, and have them book the human meeting in the same visit, after the AI interview.
 *
 * 2026-12-05 (Ali): "make it mandatory for Build, Not sure and Guide. Create a questionnaire for Train but allow them to
 * skip it ... If they select Now for the AI interview then don't make them schedule the time until it's done. If they want
 * to schedule the AI interview in the future, then force them to do both ... You must have a human interview setup."
 *
 *   Build, Not sure, Guide:  plan -> Now:      interview -> meeting -> done
 *                                   Schedule: (AI time, step 1 of 2) -> meeting (step 2 of 2) -> done -> interview at its time
 *   Train:                   questions (answer or skip) -> meeting -> done
 *
 * `resumeStage` picks up where they left off on a reload or from an emailed link; "done" always has a meeting.
 */
export type Stage = 'loading' | 'missing' | 'plan' | 'questions' | 'meeting' | 'interview' | 'done';

/** Where a returning visitor belongs. A scheduled interview whose time has come opens the interview. */
export function resumeStage(s: IntakeStatus, now = new Date()): Stage {
  if (engagementOrBuild(s.engagement) === 'train') {
    if (!s.training) return 'questions';
    return s.meeting ? 'done' : 'meeting';
  }
  if (s.interviewed) return s.meeting ? 'done' : 'meeting';
  if (s.call === 'in_progress' || s.call === 'writing_up') return 'interview';
  if (!s.interviewMode) return 'plan';
  if (s.interviewMode === 'now') return 'interview';
  if (!s.meeting) return 'meeting';
  const at = s.interviewScheduledFor ? new Date(s.interviewScheduledFor).getTime() : 0;
  return at && now.getTime() >= at - 15 * 60_000 ? 'interview' : 'done';
}

export function pathState(s: IntakeStatus, stage: Stage, files: SharedFile[]): PathState {
  const train = engagementOrBuild(s.engagement) === 'train';
  const firstDone = train ? Boolean(s.training) : s.interviewed;
  return {
    interview: firstDone ? 'done' : stage === 'plan' || stage === 'interview' || stage === 'questions' ? 'current' : 'next',
    theirResearch: files.length ? 'done' : 'next',
    ourResearch: 'next',
    meeting: stage === 'meeting' ? 'current' : s.meeting ? 'done' : 'next',
    notes: {
      interview: train
        ? (s.training === 'skipped' ? 'Skipped: we cover it in the meeting' : undefined)
        : !s.interviewed && s.interviewMode === 'later' && s.interviewScheduledFor ? `Scheduled: ${whenLabel(s.interviewScheduledFor)}` : undefined,
      theirResearch: files.length ? `${files.length} file${files.length === 1 ? '' : 's'} shared` : undefined,
      ourResearch: train ? (s.training === 'answered' ? 'Drafting from your answers' : undefined) : s.interviewed ? 'Under way now' : 'Starts as soon as your AI interview is in',
      meeting: s.meeting ? `Booked: ${whenLabel(s.meeting.start)}` : undefined,
    },
  };
}

/** The label above the meeting picker: where they are in the flow. */
export function meetingKicker(s: IntakeStatus): string {
  if (engagementOrBuild(s.engagement) === 'train') return 'Step 2 · Required';
  if (s.interviewed) return 'Last step · Required';
  return 'Step 2 of 2 · Required';
}

export interface DemoPilotIntakeProps {
  token: string;
  /** The number they gave, to say back while we call. Absent after a reload. */
  phone?: string;
}

export function DemoPilotIntake({ token, phone }: DemoPilotIntakeProps): React.ReactElement {
  const [stage, setStage] = useState<Stage>('loading');
  const [status, setStatus] = useState<IntakeStatus | null>(null);
  const [files, setFiles] = useState<SharedFile[]>([]);

  const refresh = useCallback(async (next?: Stage): Promise<void> => {
    try {
      const s = await getIntakeStatus(token);
      setStatus(s);
      setFiles(s.files || []);
      setStage(next || resumeStage(s));
    } catch {
      setStage('missing');
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const interviewDone = useCallback(() => {
    void refresh();
  }, [refresh]);

  if (stage === 'loading') return <p className="cbv2-dpi__wait">Loading your next steps…</p>;
  if (stage === 'missing' || !status) {
    return (
      <p className="cbv2-dpi__wait">
        We could not find that request. Email <a href="mailto:info@colaberry.com">info@colaberry.com</a> and we will pick it up.
      </p>
    );
  }

  const engagement = engagementOrBuild(status.engagement);
  const train = engagement === 'train';
  const minutes = status.firstStep?.minutes || (engagement === 'guide' ? 7 : train ? 3 : 10);
  const perYear = hoursPerYear(status.hoursPerWeek ?? null);
  const onBooked = (m: Meeting): void => {
    setStatus({ ...status, meeting: m });
    void refresh();
  };
  const scheduledAi = !train && !status.interviewed && status.interviewMode === 'later' && status.interviewScheduledFor
    ? { text: aiWhenText(status.interviewScheduledFor, status.interviewVia), onChange: () => setStage('plan') }
    : null;

  return (
    <div className="cbv2-dpi" data-testid="demo-pilot-intake">
      {stage === 'plan' && !train && perYear !== null && engagement === 'build' ? (
        <p className="cbv2-dpi__fig" data-testid="intake-savings">
          <span>You told us this process takes</span>
          <b>{formatHours(perYear)} hours a year</b>
          <span>
            {status.peopleCount ? `${status.peopleCount} ${status.peopleCount === 1 ? 'person' : 'people'}, ` : ''}
            {status.hoursPerWeek} hours a week. That is the time a pilot goes after.
          </span>
        </p>
      ) : null}

      <IntakePath state={pathState(status, stage, files)} engagement={engagement} />

      {/* 2026-12-05: the choice comes first; what the interview is for and the time comparison sit under it. */}
      {stage === 'plan' && !train ? (
        <>
          <InterviewPlan token={token} callAvailable={status.callAvailable} minutes={minutes} engagement={engagement === 'guide' ? 'guide' : 'build'}
            current={status.interviewMode === 'later' ? { at: status.interviewScheduledFor || null, via: status.interviewVia || null } : null}
            onPlanned={(plan) => void refresh(plan.mode === 'now' ? 'interview' : 'meeting')} />
          <IntakePurpose minutes={minutes} engagement={engagement === 'guide' ? 'guide' : 'build'} />
        </>
      ) : null}

      {stage === 'questions' ? <TrainingQuestions token={token} minutes={minutes} onDone={() => void refresh('meeting')} /> : null}

      {stage === 'meeting' ? (
        <MeetingPicker token={token} anchorKey={`${status.interviewMode}-${status.interviewScheduledFor || ''}-${status.interviewed}`} onBooked={onBooked}
          kicker={meetingKicker(status)} aiInterview={scheduledAi} afterInterview={!train} />
      ) : null}

      {stage === 'interview' ? <InterviewRunner token={token} status={status} phone={phone} onDone={interviewDone} /> : null}

      {stage === 'done' ? (
        <section className="cbv2-dpi__card cbv2-dpi__done" aria-labelledby="dpi-done-title" data-testid="intake-done">
          <h2 id="dpi-done-title" className="cbv2-dpi__h">{status.interviewed || status.training === 'answered' ? 'Thank you. You are all set.' : 'You are all set.'}</h2>
          <ul className="cbv2-dpi__summary">
            {train ? (
              <li data-testid="done-training">
                <strong>Training questions:</strong>{' '}
                {status.training === 'answered' ? 'thank you. We are drafting your training plan.' : 'skipped. We will cover them in the meeting.'}
              </li>
            ) : (
              <li data-testid="done-interview">
                <strong>AI interview:</strong>{' '}
                {status.interviewed
                  ? (engagement === 'guide' ? 'done. We are drafting your team’s build plan now.' : 'done. We are researching your company and drafting your options now.')
                  : status.interviewScheduledFor
                    ? `${aiWhenText(status.interviewScheduledFor, status.interviewVia)}.`
                    : 'not done yet.'}
              </li>
            )}
            {status.meeting ? (
              <li data-testid="done-meeting">
                <strong>Meeting with Business Development:</strong> {whenLabel(status.meeting.start)}, 30 minutes on Google Meet. The invite is in your inbox.
              </li>
            ) : null}
          </ul>
          {!train && !status.interviewed ? (
            <button type="button" className="cbv2-btn cbv2-btn--line" onClick={() => setStage('interview')}>
              Do my AI interview now instead
            </button>
          ) : null}
          <p className="cbv2-dpi__wait" data-testid="intake-my-pilot">
            See where things stand any time at <Link to="/my-pilot">My pilot</Link>.
          </p>
        </section>
      ) : null}

      {stage !== 'interview' ? <ResearchUpload token={token} files={files} onChange={setFiles} /> : null}
    </div>
  );
}

export default DemoPilotIntake;
