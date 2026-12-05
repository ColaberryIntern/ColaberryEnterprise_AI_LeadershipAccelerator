import React, { useState } from 'react';
import { errorText, setInterviewPlan } from '../../../services/enterpriseIntakeApi';
import { INTERVIEW_TOPICS, laterBounds, whenLabel } from './intakeModel';

/**
 * InterviewPlan - the AI interview: start now, or schedule it together with the meeting (2026-12-05).
 *
 * Ali: "add the scheduler for the AI interview and the Human interview together and try to get them to book at the same
 * time, with a 'Now' button which would bring the options for doing the AI interview right then. If they book the
 * interview with AI then we should call them at that time ... If they select Now ... don't make them schedule the time
 * until it's done. If they want to schedule the AI interview in the future, then force them to do both. Tell them how
 * long it would take, and allow them to do it now or schedule for later where they can get more information."
 *
 *   Now        -> the interview starts at once; the meeting is booked after it (DemoPilotIntake).
 *   Schedule   -> step 1 of 2 here (the AI interview time, called by default when we may call), then step 2 of 2 is
 *                 the meeting picker, which the page does not let them leave until a meeting is booked.
 * Required for Build, Not sure and Guide: there is no skip.
 */
export interface InterviewPlanProps {
  token: string;
  callAvailable: boolean;
  minutes: number;
  engagement: 'build' | 'guide';
  /** Their current plan, when they came back to change it. */
  current?: { at: string | null; via: 'chat' | 'call' | null } | null;
  onPlanned: (plan: { mode: 'now' | 'later'; at: string | null; via: 'chat' | 'call' }) => void;
}

export function InterviewPlan({ token, callAvailable, minutes, engagement, current, onPlanned }: InterviewPlanProps): React.ReactElement {
  const bounds = laterBounds();
  const [mode, setMode] = useState<'now' | 'later' | null>(current?.at ? 'later' : null);
  const [at, setAt] = useState(current?.at ? toLocalInput(current.at) : bounds.suggested);
  // Ali: "If they book the interview with AI then we should call them at that time." A call is the default wherever we may call.
  const [via, setVia] = useState<'chat' | 'call'>(callAvailable && current?.via !== 'chat' ? 'call' : 'chat');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const submit = async (chosen: 'now' | 'later'): Promise<void> => {
    setNote('');
    if (chosen === 'later' && !at) {
      setNote('Pick a day and time for your AI interview.');
      return;
    }
    setBusy(true);
    try {
      const plan = await setInterviewPlan(token, chosen === 'later' ? { mode: 'later', at: new Date(at).toISOString(), via } : { mode: 'now' });
      onPlanned(plan);
    } catch (err) {
      setNote(errorText(err, 'That did not save. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const purpose = engagement === 'guide'
    ? 'We use it to draft your team’s build plan, so your meeting with Business Development starts from a plan, not a blank page.'
    : 'We use it to research your company and draft pilot options, so your meeting with Business Development starts with your options.';

  return (
    <section className="cbv2-dpi__card" aria-labelledby="dpi-plan-title" data-testid="interview-plan">
      <p className="cbv2-dpi__kicker">Step 1 · Required</p>
      <h2 id="dpi-plan-title" className="cbv2-dpi__h">Your AI interview takes about {minutes} minutes</h2>
      <p className="cbv2-dpi__lead">{purpose}</p>

      <details className="cbv2-dpi__topics" data-testid="interview-topics">
        <summary>What it will ask, so you can prepare</summary>
        <ul>
          {INTERVIEW_TOPICS[engagement].map((t) => <li key={t}>{t}</li>)}
        </ul>
        <p className="cbv2-dpi__hint">No preparation is required. If you would like to gather numbers or ask a colleague first, schedule it.</p>
      </details>

      <div className="cbv2-dpi__choices">
        <button type="button" className="cbv2-dpi__choice" aria-pressed={mode === 'now'} onClick={() => { setMode('now'); void submit('now'); }} disabled={busy} data-testid="plan-now">
          <strong>Start now</strong>
          <span>About {minutes} minutes, typed or by phone. You book your meeting right after.</span>
        </button>
        <button type="button" className="cbv2-dpi__choice" aria-pressed={mode === 'later'} onClick={() => setMode('later')} disabled={busy} data-testid="plan-later">
          <strong>Schedule it</strong>
          <span>Pick a time for your AI interview and your meeting together, in one go.</span>
        </button>
      </div>

      {mode === 'later' ? (
        <div className="cbv2-dpi__later" data-testid="interview-later">
          <p className="cbv2-dpi__stepper" aria-live="polite"><b>1</b> AI interview time <span aria-hidden="true">→</span> <i>2</i> Your meeting</p>
          <label htmlFor="dpi-later-at">When should we do your AI interview?</label>
          <input id="dpi-later-at" type="datetime-local" value={at} min={bounds.min} max={bounds.max} onChange={(e) => setAt(e.target.value)} />
          {callAvailable ? (
            <fieldset className="cbv2-dpi__via">
              <legend>How</legend>
              <label><input type="radio" name="dpi-via" checked={via === 'call'} onChange={() => setVia('call')} /> Our AI calls you at that time, on the number you gave us</label>
              <label><input type="radio" name="dpi-via" checked={via === 'chat'} onChange={() => setVia('chat')} /> Email me a link instead and I will type it</label>
            </fieldset>
          ) : (
            <p className="cbv2-dpi__hint">We email you the link at that time. It takes about {minutes} minutes, typed.</p>
          )}
          <button type="button" className="cbv2-btn cbv2-btn--primary" onClick={() => void submit('later')} disabled={busy} data-testid="plan-next">
            {busy ? 'Saving…' : 'Next: book your meeting'}
          </button>
          <p className="cbv2-dpi__hint">Your meeting with Business Development is at least a day after your AI interview, so the research is ready.</p>
        </div>
      ) : null}

      {note ? <p className="cbv2-field5__err" role="alert">{note}</p> : null}
    </section>
  );
}

/** An ISO time as a datetime-local value in the visitor's zone. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Exported for the meeting step's summary line. */
export const aiWhenText = (at: string, via: 'chat' | 'call' | null | undefined): string =>
  `${whenLabel(at)}, ${via === 'call' ? 'we call you' : 'we email you the link'}`;

export default InterviewPlan;
