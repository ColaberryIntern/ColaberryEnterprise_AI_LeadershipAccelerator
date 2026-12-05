import React, { useState } from 'react';
import { TrainingAnswers, errorText, saveTrainingAnswers } from '../../../services/enterpriseIntakeApi';

/**
 * TrainingQuestions - the Train questionnaire (Ali, 2026-12-05: "Create a questionnaire for Train but allow them to skip
 * it ... If they skip ... have them book their Human interview").
 *
 * Two required answers (how many people, which teams) and four optional ones. "Skip" is always there; either way the
 * page goes on to the meeting with Business Development, which every client books.
 */
export interface TrainingQuestionsProps {
  token: string;
  minutes: number;
  onDone: (state: 'answered' | 'skipped') => void;
}

const LEVELS: Array<[NonNullable<TrainingAnswers['level']>, string]> = [
  ['new', 'Mostly new to AI'], ['some', 'Some use it now and then'], ['regular', 'Most use it regularly'], ['mixed', 'A mix'],
];
const TIMINGS: Array<[NonNullable<TrainingAnswers['timing']>, string]> = [
  ['this_month', 'This month'], ['next_quarter', 'Next quarter'], ['later', 'Later'], ['not_sure', 'Not sure yet'],
];
const FORMATS: Array<[NonNullable<TrainingAnswers['format']>, string]> = [
  ['live', 'Live online sessions'], ['self_paced', 'Self-paced'], ['mix', 'A mix of both'], ['not_sure', 'Not sure yet'],
];

export function TrainingQuestions({ token, minutes, onDone }: TrainingQuestionsProps): React.ReactElement {
  const [seats, setSeats] = useState('');
  const [teams, setTeams] = useState('');
  const [level, setLevel] = useState<TrainingAnswers['level']>();
  const [goals, setGoals] = useState('');
  const [timing, setTiming] = useState<TrainingAnswers['timing']>();
  const [format, setFormat] = useState<TrainingAnswers['format']>();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ seats?: string; teams?: string; form?: string }>({});

  const send = async (body: TrainingAnswers | { skip: true }): Promise<void> => {
    setBusy(true);
    setErrors({});
    try {
      const r = await saveTrainingAnswers(token, body);
      onDone(r.state);
    } catch (err) {
      setErrors({ form: errorText(err, 'That did not save. Please try again.') });
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent): void => {
    e.preventDefault();
    const n = Number(seats);
    const next: typeof errors = {};
    if (!Number.isInteger(n) || n < 1 || n > 100000) next.seats = 'Enter how many people, as a whole number.';
    if (!teams.trim()) next.teams = 'Tell us which teams or roles.';
    if (next.seats || next.teams) {
      setErrors(next);
      return;
    }
    void send({ seats: n, teams: teams.trim(), ...(level ? { level } : {}), ...(goals.trim() ? { goals: goals.trim() } : {}), ...(timing ? { timing } : {}), ...(format ? { format } : {}) });
  };

  return (
    <section className="cbv2-dpi__card" aria-labelledby="dpi-train-title" data-testid="training-questions">
      <p className="cbv2-dpi__kicker">Step 1 · Optional</p>
      <h2 id="dpi-train-title" className="cbv2-dpi__h">A few questions about your training, about {minutes} minutes</h2>
      <p className="cbv2-dpi__lead">
        Your answers let us bring a draft training plan to your meeting with Business Development. Rather talk it through? Skip
        this and we cover it in the meeting.
      </p>
      <form className="cbv2-dpi__form" onSubmit={submit} noValidate>
        <label htmlFor="dpi-t-seats">How many people would you like to train? <em>Required</em></label>
        <input id="dpi-t-seats" type="number" inputMode="numeric" min={1} max={100000} value={seats} onChange={(e) => setSeats(e.target.value)}
          aria-invalid={Boolean(errors.seats)} aria-describedby={errors.seats ? 'dpi-t-seats-err' : undefined} />
        {errors.seats ? <p id="dpi-t-seats-err" className="cbv2-field5__err">{errors.seats}</p> : null}

        <label htmlFor="dpi-t-teams">Which teams or roles? <em>Required</em></label>
        <input id="dpi-t-teams" type="text" maxLength={500} placeholder="For example: managers, finance analysts, customer service" value={teams}
          onChange={(e) => setTeams(e.target.value)} aria-invalid={Boolean(errors.teams)} aria-describedby={errors.teams ? 'dpi-t-teams-err' : undefined} />
        {errors.teams ? <p id="dpi-t-teams-err" className="cbv2-field5__err">{errors.teams}</p> : null}

        <fieldset className="cbv2-dpi__via">
          <legend>Where are they with AI today?</legend>
          {LEVELS.map(([v, label]) => (
            <label key={v}><input type="radio" name="dpi-t-level" checked={level === v} onChange={() => setLevel(v)} /> {label}</label>
          ))}
        </fieldset>

        <label htmlFor="dpi-t-goals">What should they be able to do after the training?</label>
        <textarea id="dpi-t-goals" rows={3} maxLength={1000} value={goals} onChange={(e) => setGoals(e.target.value)} />

        <fieldset className="cbv2-dpi__via">
          <legend>When would you like to start?</legend>
          {TIMINGS.map(([v, label]) => (
            <label key={v}><input type="radio" name="dpi-t-timing" checked={timing === v} onChange={() => setTiming(v)} /> {label}</label>
          ))}
        </fieldset>

        <fieldset className="cbv2-dpi__via">
          <legend>Which format suits your team?</legend>
          {FORMATS.map(([v, label]) => (
            <label key={v}><input type="radio" name="dpi-t-format" checked={format === v} onChange={() => setFormat(v)} /> {label}</label>
          ))}
        </fieldset>

        {errors.form ? <p className="cbv2-field5__err" role="alert">{errors.form}</p> : null}
        <div className="cbv2-dpi__actions">
          <button type="submit" className="cbv2-btn cbv2-btn--primary" disabled={busy} data-testid="training-send">
            {busy ? 'Saving…' : 'Send and book my meeting'}
          </button>
          <button type="button" className="cbv2-btn cbv2-btn--line" disabled={busy} onClick={() => void send({ skip: true })} data-testid="training-skip">
            Skip, I will cover it in the meeting
          </button>
        </div>
      </form>
    </section>
  );
}

export default TrainingQuestions;
