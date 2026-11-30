import React, { useCallback, useEffect, useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { getTargets, saveTarget, type TargetsPayload } from '../../../../services/admissionsOpsTargetsApi';
import { centralTime } from '../today/todayFormat';

/**
 * The enrollment target on Setup (AO5.2). Everyone with the section sees the current target and every edit (who and
 * when); leadership can set a new one. A save is a new row, never an overwrite. The server checks who may save and
 * every field; this form only shapes the input (the rate is typed as a percent and sent as a fraction).
 */
type Form = { label: string; target: string; starts_on: string; ends_on: string; rate_pct: string; note: string };
const EMPTY: Form = { label: '', target: '', starts_on: '', ends_on: '', rate_pct: '', note: '' };
const errorOf = (err: unknown) => (err as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'The target was not saved.';

export default function TargetPanel(): React.ReactElement {
  const [data, setData] = useState<TargetsPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(() => { setFailed(false); getTargets().then(setData).catch(() => setFailed(true)); }, []);
  useEffect(() => { load(); }, [load]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMessage(null);
    saveTarget({ label: form.label, target: Number(form.target), starts_on: form.starts_on, ends_on: form.ends_on, assumed_rate: Number(form.rate_pct) / 100, ...(form.note.trim() ? { note: form.note } : {}) })
      .then(() => { setForm(EMPTY); setMessage('Saved. Today now uses this target.'); load(); })
      .catch((err) => setMessage(errorOf(err)))
      .finally(() => setBusy(false));
  };
  const c = data?.current;
  return (
    <SectionCard title="Enrollment target" subtitle="Set by leadership. Every change is kept, with who made it and when." icon="flag-line">
      {failed && <p className="ops-muted small" role="alert" data-testid="target-error">The targets did not load.</p>}
      {data && (c
        ? <p className="mb-2" data-testid="target-current"><strong>{c.target.toLocaleString('en-US')}</strong> for {c.label}, {c.starts_on} to {c.ends_on}, at an assumed {Math.round(c.assumed_rate * 1000) / 10}%. Set by {c.set_by} on {centralTime(c.set_at)}.</p>
        : <p className="mb-2" data-testid="target-current">No target covers today.</p>)}
      {data?.may_edit && (
        <form className="row g-2 mb-3" onSubmit={submit} data-testid="target-form">
          <label className="col-12 col-md-4 small">Period name<input className="form-control form-control-sm" maxLength={80} required value={form.label} onChange={set('label')} data-testid="target-label" /></label>
          <label className="col-6 col-md-2 small">Target<input className="form-control form-control-sm" type="number" min={1} step={1} required value={form.target} onChange={set('target')} data-testid="target-number" /></label>
          <label className="col-6 col-md-2 small">Assumed rate (%)<input className="form-control form-control-sm" type="number" min={0.1} max={100} step={0.1} required value={form.rate_pct} onChange={set('rate_pct')} data-testid="target-rate" /></label>
          <label className="col-6 col-md-2 small">Starts<input className="form-control form-control-sm" type="date" required value={form.starts_on} onChange={set('starts_on')} data-testid="target-starts" /></label>
          <label className="col-6 col-md-2 small">Ends<input className="form-control form-control-sm" type="date" required value={form.ends_on} onChange={set('ends_on')} data-testid="target-ends" /></label>
          <label className="col-12 col-md-10 small">Note (optional)<input className="form-control form-control-sm" maxLength={500} value={form.note} onChange={set('note')} /></label>
          <div className="col-12 col-md-2 d-flex align-items-end"><button type="submit" className="btn btn-sm btn-primary w-100" disabled={busy} data-testid="target-save">{busy ? 'Saving' : 'Save target'}</button></div>
        </form>
      )}
      {message && <p className="small" role="status" data-testid="target-message">{message}</p>}
      {data && data.history.length > 0 && (
        <details>
          <summary className="small">Every change ({data.history.length})</summary>
          <ul className="list-unstyled small mb-0 mt-2" data-testid="target-history">
            {data.history.map((h) => <li key={h.id}>{centralTime(h.set_at)}: {h.set_by} set {h.target.toLocaleString('en-US')} for {h.label} ({h.starts_on} to {h.ends_on}){h.note ? `. ${h.note}` : ''}</li>)}
          </ul>
        </details>
      )}
    </SectionCard>
  );
}
