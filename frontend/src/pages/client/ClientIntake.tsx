import React, { useCallback, useEffect, useRef, useState } from 'react';
import { card, h2, muted, pillBtn, sub, inputStyle } from '../portal/company/companyUi';
import { getIntakeDraft, saveIntakeStep, promoteIntakeDraft, IntakeDraft } from '../../services/orgApi';
import { DEPARTMENTS, SERVICE_CHOICES, START_TIMINGS } from '../publicV2/demoPilotModel';
import { PHONE_CONSENT_TEXT } from '../../config/consentText';
import { STEPS, LABELS, Values, toValues, sliceFor, firstOpen, fixText } from './clientIntakeModel';
import StageLine from './StageLine';

/**
 * ClientIntake (SC9.2, R5_DESIGN_NOTE.md D5): "Finish your intake" on the client site, for someone who signed up on
 * Ali's card and has a draft intake (SC9.1). One step at a time, each saved as it goes, a meter from the server's
 * completeness rule, resume at the first missing step. Saving the last step sends the intake once (the server's
 * promotion claims first); a failure keeps every answer and says "That did not save. Try again."
 * No draft (or the draft cannot be read): `fallback` renders instead, which is ClientPage's own "no AI project" card.
 */
export const SAVE_FAILED = 'That did not save. Try again.';

const field: React.CSSProperties = { display: 'grid', gap: 'var(--space-2)' };
const input: React.CSSProperties = { ...inputStyle, width: '100%', minHeight: 44, boxSizing: 'border-box' };
const btn: React.CSSProperties = { ...pillBtn, minHeight: 44 };
const check: React.CSSProperties = { display: 'flex', gap: 'var(--space-3)', alignItems: 'flex-start' };

type ApiError = { response?: { status?: number; data?: { error?: string; fields?: string[] } } };
const messageFor = (err: unknown): string => {
  const r = (err as ApiError)?.response;
  if (r?.status === 400 && r.data?.fields) return fixText(r.data.fields);
  if (r?.status === 409 || (r?.status === 502 && r.data?.error && r.data.error !== SAVE_FAILED)) return r.data?.error || SAVE_FAILED;
  return SAVE_FAILED;
};

export default function ClientIntake({ fallback, onSent }: { fallback: React.ReactNode; onSent?: () => void }): React.ReactElement {
  const [state, setState] = useState<'loading' | 'none' | 'ready' | 'sent'>('loading');
  const [draft, setDraft] = useState<IntakeDraft | null>(null);
  const [values, setValues] = useState<Values>({});
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const sending = useRef(false);

  useEffect(() => {
    let live = true;
    getIntakeDraft()
      .then((d) => {
        if (!live) return;
        if (!d) { setState('none'); return; }
        setDraft(d); setValues(toValues(d.answers)); setAt(firstOpen(d)); setState(d.promoted ? 'sent' : 'ready');
      })
      .catch(() => { if (live) setState('none'); });
    return () => { live = false; };
  }, []);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true; setBusy(true); setMsg(null);
    try {
      await promoteIntakeDraft();
      // The stage line on the sent view comes from the server's read after the send; if that read fails, no line
      // rather than the stale pre-send one (the intake itself is sent either way).
      const fresh = await getIntakeDraft().catch(() => null);
      setDraft(fresh && fresh.promoted ? fresh : null);
      setState('sent');
      onSent?.();
    } catch (err) { setMsg(messageFor(err)); } finally { sending.current = false; setBusy(false); }
  }, [onSent]);

  const save = useCallback(async () => {
    const step = STEPS[at];
    setBusy(true); setMsg(null);
    let next: IntakeDraft | null = null;
    try {
      next = await saveIntakeStep(step.key, sliceFor(step.key, values));
    } catch (err) { setMsg(messageFor(err)); setBusy(false); return; }
    setBusy(false);
    if (!next) return;
    setDraft(next);
    const open = firstOpen(next);
    setAt(open);
    if (next.complete) void send();
  }, [at, values, send]);

  if (state === 'loading') return <div style={{ ...muted, padding: 'var(--space-8)', textAlign: 'center' }}>Loading your intake…</div>;
  if (state === 'sent') {
    return (
      <section data-testid="client-intake-sent" style={{ ...card, maxWidth: 640, margin: 'var(--space-8) auto' }} aria-labelledby="ci-sent">
        <h1 id="ci-sent" style={h2}>Your intake is in.</h1>
        {draft?.promoted && draft.stages ? <StageLine stages={draft.stages} /> : null}
        <p style={muted}>We have what we need to plan your pilot. This page shows your AI project once it is set up.</p>
      </section>
    );
  }
  if (state === 'none' || !draft) return <>{fallback}</>;

  const done = draft.steps.filter((s) => s.done).length;
  const set = (f: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [f]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));
  const text = (f: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div style={field}>
      <label htmlFor={`ci-${f}`}>{LABELS[f]}</label>
      <input id={`ci-${f}`} value={String(values[f] ?? '')} onChange={set(f)} disabled={busy} style={input} {...extra} />
    </div>
  );
  const pick = (f: string, options: readonly string[]) => (
    <div style={field}>
      <label htmlFor={`ci-${f}`}>{LABELS[f]}</label>
      <select id={`ci-${f}`} value={String(values[f] ?? '')} onChange={set(f)} disabled={busy} style={input}>
        <option value="">Choose one</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
  const tick = (f: string, label: string) => (
    <div style={check}>
      <input type="checkbox" id={`ci-${f}`} checked={values[f] === true} onChange={set(f)} disabled={busy} style={{ width: 22, height: 22, flex: 'none' }} />
      <label htmlFor={`ci-${f}`}>{label}</label>
    </div>
  );

  const body: Record<string, React.ReactNode> = {
    process: (
      <>
        <fieldset style={{ ...field, border: 0, padding: 0, margin: 0 }}>
          <legend style={{ marginBottom: 'var(--space-2)' }}>{LABELS.service}</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
            {SERVICE_CHOICES.map((c) => (
              <label key={c.value} style={{ display: 'inline-flex', gap: 'var(--space-2)', alignItems: 'center', minHeight: 44 }}>
                <input type="radio" name="ci-service" value={c.value} checked={values.service === c.value} onChange={set('service')} disabled={busy} />{c.label}
              </label>
            ))}
          </div>
        </fieldset>
        {pick('department', DEPARTMENTS)}
        {pick('startTiming', START_TIMINGS)}
        <div style={field}>
          <label htmlFor="ci-process">{LABELS.process}</label>
          <textarea id="ci-process" rows={4} value={String(values.process ?? '')} onChange={set('process')} disabled={busy} style={input}
            placeholder="What happens today, who does it, and where it hurts." />
        </div>
      </>
    ),
    figures: (
      <>
        <p style={muted}>They are how we pick the pilot, and how you will judge it. Rough is fine.</p>
        {text('peopleCount', { inputMode: 'numeric', placeholder: 'e.g. 4' })}
        {text('hoursPerWeek', { inputMode: 'decimal', placeholder: 'e.g. 20' })}
        {text('requiredReturn', { placeholder: 'e.g. hours back, faster close' })}
        {text('otherDeciders', { placeholder: 'e.g. our CFO and IT lead' })}
      </>
    ),
    about: (
      <>
        {text('fullName', { autoComplete: 'name' })}
        <p style={muted} data-testid="ci-email">Work email: {String(draft.answers.email ?? '')} (the email you signed in with)</p>
        {text('company', { autoComplete: 'organization' })}
        {text('role', { autoComplete: 'organization-title' })}
        {text('website', { autoComplete: 'url', placeholder: 'e.g. acme.com' })}
      </>
    ),
    reach: (
      <>
        {text('phone', { type: 'tel', inputMode: 'tel', autoComplete: 'tel' })}
        {tick('callConsent', PHONE_CONSENT_TEXT)}
        {tick('consentContact', 'I agree that Colaberry may contact me about this request.')}
      </>
    ),
  };

  return (
    <section data-testid="client-intake" style={{ ...card, maxWidth: 640, margin: 'var(--space-6) auto', display: 'grid', gap: 'var(--space-4)' }} aria-labelledby="ci-title">
      <header>
        <div style={{ ...sub, color: 'var(--brand-accent)' }}>Your AI project</div>
        <h1 id="ci-title" style={h2}>Finish your intake</h1>
        <p style={muted}>A few answers so we can plan your pilot. Each step saves as you go.</p>
        {draft.stages ? <StageLine stages={draft.stages} /> : null}
      </header>
      <div>
        <div role="progressbar" aria-label="Intake progress" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={done} data-testid="ci-meter"
          style={{ height: 8, borderRadius: 4, background: 'var(--border-subtle)', overflow: 'hidden' }}>
          <div style={{ width: `${(done / STEPS.length) * 100}%`, height: '100%', background: 'var(--brand-accent)' }} />
        </div>
        <p style={{ ...muted, marginTop: 'var(--space-2)' }}>{done} of {STEPS.length} steps done</p>
      </div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }} aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button type="button" onClick={() => { setAt(i); setMsg(null); }} disabled={busy} aria-current={i === at ? 'step' : undefined}
              data-done={draft.steps[i]?.done ? 'true' : 'false'}
              style={{ ...btn, background: i === at ? 'var(--brand-accent)' : 'transparent', color: i === at ? '#fff' : 'var(--text-link)', border: 'var(--border-1) solid var(--border-default)' }}>
              {draft.steps[i]?.done ? <i className="ri-check-line" aria-hidden="true" style={{ marginRight: 4 }} /> : null}{s.title}{draft.steps[i]?.done ? <span className="visually-hidden"> (done)</span> : null}
            </button>
          </li>
        ))}
      </ol>
      {at < STEPS.length ? (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 'var(--space-4)' }} data-testid={`ci-step-${STEPS[at].key}`} noValidate>
          <h2 style={h2}>{STEPS[at].title}</h2>
          {body[STEPS[at].key]}
          <button type="submit" disabled={busy} style={{ ...btn, justifySelf: 'start', opacity: busy ? 0.7 : 1 }}>{busy ? 'Saving…' : 'Save and continue'}</button>
        </form>
      ) : (
        <div data-testid="ci-send" style={{ display: 'grid', gap: 'var(--space-3)' }}>
          <h2 style={h2}>Ready to send</h2>
          <p style={muted}>Every step is done. Send your intake so we can plan your pilot.</p>
          <button type="button" onClick={() => void send()} disabled={busy} style={{ ...btn, justifySelf: 'start', opacity: busy ? 0.7 : 1 }}>{busy ? 'Sending…' : 'Send my intake'}</button>
        </div>
      )}
      {msg ? <p role="alert" style={{ ...muted, color: 'var(--color-danger, #B3261E)' }}>{msg}</p> : null}
    </section>
  );
}
