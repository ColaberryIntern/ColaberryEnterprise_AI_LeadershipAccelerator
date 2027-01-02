import React, { useState } from 'react';
import type { PublicPack, TryItBody, TryItKey } from '../../services/solutionPackApi';

/**
 * The try-it form (SP1.2), in the pack's own field order (the record's try_it_form). Text fields, the lines written as
 * checkboxes, the persona as a radio group. The server checks the same required fields; this only saves a round trip.
 */
const TEXT: Partial<Record<TryItKey, { type: string; max: number; autoComplete: string }>> = {
  agency: { type: 'text', max: 100, autoComplete: 'organization' },
  agent_first_name: { type: 'text', max: 60, autoComplete: 'given-name' },
  website: { type: 'url', max: 300, autoComplete: 'url' },
  city: { type: 'text', max: 80, autoComplete: 'address-level2' },
  office_hours: { type: 'text', max: 160, autoComplete: 'off' },
  summary_email: { type: 'email', max: 255, autoComplete: 'email' },
};

export interface TryItValues { text: Partial<Record<TryItKey, string>>; lines: string[]; persona: string }

export function toBody(v: TryItValues): TryItBody {
  const t = (k: TryItKey) => (v.text[k] ?? '').trim();
  const opt = (k: TryItKey) => (t(k) ? t(k) : undefined);
  return {
    agency: t('agency'), agent_first_name: t('agent_first_name'), city: t('city'), lines: v.lines, persona: v.persona,
    website: opt('website'), office_hours: opt('office_hours'), summary_email: opt('summary_email'),
  };
}

export function missingOf(pack: PublicPack, v: TryItValues): string[] {
  return pack.try_it_form.filter((f) => f.required).filter((f) => {
    if (f.key === 'lines') return v.lines.length === 0;
    if (f.key === 'persona') return !v.persona;
    return !(v.text[f.key] ?? '').trim();
  }).map((f) => f.label);
}

export default function TryItForm({ pack, busy, error, onSubmit }: { pack: PublicPack; busy: boolean; error: string | null; onSubmit: (body: TryItBody) => void }) {
  const [values, setValues] = useState<TryItValues>({ text: {}, lines: [], persona: pack.personas[0]?.key ?? '' });
  const [missing, setMissing] = useState<string[]>([]);
  const setText = (k: TryItKey, value: string) => setValues((v) => ({ ...v, text: { ...v.text, [k]: value } }));
  const toggleLine = (key: string) => setValues((v) => ({ ...v, lines: v.lines.includes(key) ? v.lines.filter((l) => l !== key) : [...v.lines, key] }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const gaps = missingOf(pack, values);
    setMissing(gaps);
    if (!gaps.length) onSubmit(toBody(values));
  };

  return (
    <form className="sp-form" onSubmit={submit} noValidate aria-describedby={missing.length || error ? 'sp-form-problem' : undefined}>
      {pack.try_it_form.map((f) => {
        const id = `sp-${f.key}`;
        const label = <>{f.label}{f.required ? <span className="sp-req" aria-hidden="true"> *</span> : <span className="sp-opt"> (optional)</span>}</>;
        if (f.key === 'lines') {
          return (
            <fieldset key={f.key} className="sp-field">
              <legend className="sp-label">{label}</legend>
              <div className="sp-chips">
                {pack.lines.map((l) => (
                  <label key={l.key} className={`sp-chip ${values.lines.includes(l.key) ? 'on' : ''}`}>
                    <input type="checkbox" checked={values.lines.includes(l.key)} onChange={() => toggleLine(l.key)} /> {l.label}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        }
        if (f.key === 'persona') {
          return (
            <fieldset key={f.key} className="sp-field">
              <legend className="sp-label">{label}</legend>
              <div className="sp-personas">
                {pack.personas.map((p) => (
                  <label key={p.key} className={`sp-persona ${values.persona === p.key ? 'on' : ''}`}>
                    <input type="radio" name="persona" value={p.key} checked={values.persona === p.key} onChange={() => setValues((v) => ({ ...v, persona: p.key }))} />
                    <b>{p.name}</b><span>{p.tone}{p.languages.includes('es') ? ', English and Spanish' : ''}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        }
        const spec = TEXT[f.key];
        if (!spec) return null;
        return (
          <div key={f.key} className="sp-field">
            <label className="sp-label" htmlFor={id}>{label}</label>
            <input id={id} className="form-control" type={spec.type} maxLength={spec.max} autoComplete={spec.autoComplete} required={f.required}
              value={values.text[f.key] ?? ''} onChange={(e) => setText(f.key, e.target.value)} aria-describedby={f.notes ? `${id}-note` : undefined} />
            {f.notes && <small id={`${id}-note`} className="sp-note">{f.notes}</small>}
          </div>
        );
      })}
      {(missing.length > 0 || error) && (
        <p id="sp-form-problem" className="sp-problem" role="alert">{missing.length ? `Please fill in: ${missing.join(', ')}.` : error}</p>
      )}
      <button type="submit" className="btn btn-primary sp-go" disabled={busy}>{busy ? 'Setting up your demo...' : 'Start the demo'}</button>
    </form>
  );
}
