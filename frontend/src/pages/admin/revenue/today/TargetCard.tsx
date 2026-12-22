import React, { useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { parseTarget, saveTarget, type CashToday, type Load } from './todayApi';
import { usd } from './todayModel';

/**
 * RV2.4: the monthly net-cash target (M0 Q4 default A). Empty until an owner or admin sets it, so the
 * card says "Set a target". The month's net is RV2.1's cash rule over the Central calendar month.
 */
function Editor({ initial, onDone }: { initial: number | null; onDone: (saved: boolean) => void }): React.ReactElement {
  const [text, setText] = useState(initial === null ? '' : String(initial));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (value: string) => {
    const p = parseTarget(value);
    if (!p.ok) { setError(p.error); return; }
    setBusy(true);
    setError(null);
    try {
      await saveTarget(p.dollars);
      onDone(true);
    } catch {
      setError('Could not save the target. Reload to see the current value.');
      setBusy(false);
    }
  };
  return (
    <form className="rev-target-edit" onSubmit={(e) => { e.preventDefault(); void submit(text); }} data-testid="rev-target-form">
      <label htmlFor="rev-target-input" className="form-label small mb-1">Monthly net cash target, whole dollars</label>
      <div className="d-flex gap-2 flex-wrap">
        <input id="rev-target-input" className="form-control form-control-sm" inputMode="numeric" value={text}
          onChange={(e) => setText(e.target.value)} aria-invalid={!!error} aria-describedby={error ? 'rev-target-error' : undefined}
          data-testid="rev-target-input" style={{ maxWidth: '12rem' }} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save</button>
        {initial !== null && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => void submit('')}>Clear</button>}
        <button type="button" className="btn btn-sm btn-link" disabled={busy} onClick={() => onDone(false)}>Cancel</button>
      </div>
      {error && <div id="rev-target-error" role="alert" className="text-danger small mt-1" data-testid="rev-target-error">{error}</div>}
    </form>
  );
}

export default function TargetCard({ state, reload }: { state: Load<CashToday>; reload: () => void }): React.ReactElement | null {
  const [editing, setEditing] = useState(false);
  if (state.status === 'off' || state.status === 'denied') return null;
  if (state.status !== 'ready') {
    return (
      <SectionCard title="Net cash this month" className="rev-target">
        <p className="rev-muted mb-0" data-testid="rev-target-status">{state.status === 'loading' ? 'Loading' : 'Unavailable: the cash summary did not load.'}</p>
      </SectionCard>
    );
  }
  const d = state.data;
  const p = d.progress;
  const pct = p.state === 'unset' ? 0 : Math.max(0, Math.min(100, Math.round((p.netCents / Math.max(1, p.targetCents)) * 100)));
  return (
    <SectionCard title={`${d.month.label} net cash`} subtitle={`${d.month.daysLeft} ${d.month.daysLeft === 1 ? 'day' : 'days'} left`} className="rev-target">
      <div data-testid="rev-target">
        <div className="rev-target-big" data-testid="rev-target-net">{usd(d.month.netCents)}</div>
        {d.targetUnavailable ? (
          <p className="rev-muted" data-testid="rev-target-state">Target unavailable: the setting did not load.</p>
        ) : p.state === 'unset' ? (
          <p className="mb-2" data-testid="rev-target-state"><b>Set a target</b>{d.mayEdit ? '' : '. An owner or admin sets it.'}</p>
        ) : (
          <>
            <p className="rev-muted mb-1" data-testid="rev-target-of">of {usd(p.targetCents)}</p>
            <div className="rev-target-bar" role="img" aria-label={`${pct}% of target`}><span style={{ width: `${pct}%` }} /></div>
            <p className="mt-2 mb-0" data-testid="rev-target-state">
              {p.state === 'met' ? <b>Target met</b> : <><b>{usd(p.perDayCents)}/day</b> needed to close the {usd(p.gapCents)} gap</>}
            </p>
          </>
        )}
        {editing ? (
          <Editor initial={d.targetDollars} onDone={(saved) => { setEditing(false); if (saved) reload(); }} />
        ) : (
          d.mayEdit && !d.targetUnavailable && (
            <button type="button" className="btn btn-sm btn-outline-primary mt-2" onClick={() => setEditing(true)} data-testid="rev-target-change">
              {p.state === 'unset' ? 'Set a target' : 'Change target'}
            </button>
          )
        )}
        <p className="rev-muted mt-2 mb-0">Counts {d.source}.</p>
      </div>
    </SectionCard>
  );
}
