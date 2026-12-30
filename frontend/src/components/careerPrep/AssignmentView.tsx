import React, { useState } from 'react';
import type { Assignment, AssignmentQuestion } from './assignmentApi';
import { TryRecorder } from './TryRecorder';

/**
 * Career Prep job simulations, Release 1: the Assignment tab. Three steps, top to bottom:
 *   1 Work the job       open the simulation in a new tab (sandboxed, static) and do its exercises
 *   2 Defend it          one recorded answer per stakeholder question, in the assignment's own session; once a question
 *                        has a scored answer, "A good answer includes" appears so the student compares (never before)
 *   3 Check yourself     the self-checks; ticking saves at once
 * Done = every question answered and every box ticked (the server decides and stamps it). The fiction note is always
 * shown: the companies, figures and AI are made up, and the student must say so if they describe the work.
 */
export interface AssignmentViewProps {
  a: Assignment;
  busy: boolean;
  problem: string | null;
  onStart: () => void;
  onChecks: (checked: number[]) => void;
  onScored: () => void;
  initials?: string;
}

function Question({ q, sessionId, open, onOpen, onScored, initials }: { q: AssignmentQuestion; sessionId: string; open: boolean; onOpen: () => void; onScored: () => void; initials?: string }): React.ReactElement {
  return (
    <li className={`cp-asg-q${open ? ' open' : ''}`} data-testid={`cp-asg-q-${q.index}`}>
      <button type="button" className="cp-asg-qhead" onClick={onOpen} aria-expanded={open}>
        <span className="cp-asg-n">{q.index + 1}</span>
        <span className="cp-asg-qtext"><small>{q.asker}</small>{q.text}</span>
        <span className={`cp-pill${q.answered ? ' ok' : ''}`}>{q.answered ? 'Answered' : 'To answer'}</span>
      </button>
      {open && (
        <div className="cp-asg-qbody">
          <TryRecorder sessionId={sessionId} segmentIndex={q.index} prompt={`${q.asker} asks: "${q.text}"`} initials={initials} onScored={onScored} />
          {q.goodAnswer ? (
            <div className="cp-callout" data-testid={`cp-asg-good-${q.index}`}>
              <b>A good answer includes</b>
              <ul>{q.goodAnswer.map((g) => <li key={g}>{g}</li>)}</ul>
              <p className="cp-faint">Check it in the simulation: {q.evidence}.</p>
            </div>
          ) : <p className="cp-faint" data-testid={`cp-asg-hint-${q.index}`}>Answer out loud first. What a good answer includes appears after your answer is scored.</p>}
        </div>
      )}
    </li>
  );
}

export function AssignmentView({ a, busy, problem, onStart, onChecks, onScored, initials }: AssignmentViewProps): React.ReactElement {
  const firstOpen = a.questions.find((q) => !q.answered)?.index ?? 0;
  const [open, setOpen] = useState<number | null>(firstOpen);
  const ticked = a.selfChecks.filter((c) => c.checked).map((c) => c.index);
  const toggle = (i: number) => onChecks(ticked.includes(i) ? ticked.filter((x) => x !== i) : [...ticked, i]);
  return (
    <div className="cp-asg" data-testid="cp-assignment">
      <header className="cp-asg-head">
        <span className="cp-pill">Assignment</span>
        <h2>{a.title}</h2>
        <p>{a.summary}</p>
        <p className="cp-asg-fiction" data-testid="cp-asg-fiction"><i className="ri-information-line" aria-hidden="true" /> {a.fictionNote}</p>
        {a.completedAt && <p className="cp-asg-done" role="status" data-testid="cp-asg-complete"><i className="ri-checkbox-circle-line" aria-hidden="true" /> Assignment complete. Keep practicing any answer you want sharper.</p>}
      </header>

      <section className="cp-asg-step" aria-labelledby="cp-asg-s1">
        <h3 id="cp-asg-s1"><span>1</span> Work the job</h3>
        <p>Open the simulation in a new tab. Start with <b>Guided tour</b>, then do the five exercises:</p>
        <ul className="cp-asg-ex">{a.exercises.map((e) => <li key={e.name}><b>{e.name}.</b> {e.does}</li>)}</ul>
        <a className="cp-send" href={a.path} target="_blank" rel="noopener noreferrer" data-testid="cp-asg-open"><i className="ri-external-link-line" aria-hidden="true" />Open the simulation</a>
      </section>

      <section className="cp-asg-step" aria-labelledby="cp-asg-s2">
        <h3 id="cp-asg-s2"><span>2</span> Defend it on camera</h3>
        <p>The people you worked with have {a.total} questions. Answer each one out loud, the way you would in the meeting.</p>
        {!a.sessionId ? (
          <button type="button" className="cp-send" onClick={onStart} disabled={busy} data-testid="cp-asg-start">{busy ? 'Starting...' : 'Start answering'}</button>
        ) : (
          <>
            <p className="cp-asg-progress" data-testid="cp-asg-progress"><b>{a.answered} of {a.total}</b> answered</p>
            <ol className="cp-asg-qs">
              {a.questions.map((q) => (
                <Question key={q.index} q={q} sessionId={a.sessionId as string} open={open === q.index} onOpen={() => setOpen(open === q.index ? null : q.index)} onScored={onScored} initials={initials} />
              ))}
            </ol>
          </>
        )}
      </section>

      <section className="cp-asg-step" aria-labelledby="cp-asg-s3">
        <h3 id="cp-asg-s3"><span>3</span> Check yourself</h3>
        {!a.sessionId && <p className="cp-faint">Start answering first, then tick what you can now explain.</p>}
        <ul className="cp-asg-checks">
          {a.selfChecks.map((c) => (
            <li key={c.index}>
              <label><input type="checkbox" checked={c.checked} disabled={!a.sessionId || busy} onChange={() => toggle(c.index)} data-testid={`cp-asg-check-${c.index}`} /> {c.text}</label>
            </li>
          ))}
        </ul>
      </section>
      {problem && <p role="alert" className="cp-form-problem">{problem}</p>}
    </div>
  );
}
