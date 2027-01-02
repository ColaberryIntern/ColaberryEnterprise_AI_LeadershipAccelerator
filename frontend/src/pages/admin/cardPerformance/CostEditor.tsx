import React, { useState } from 'react';

interface Props {
  sourceName: string;
  costCents: number | null;
  /** Saves the cost in cents; resolves when the report has been refreshed. */
  onSave: (costCents: number) => Promise<void>;
}

/** Inline "Set cost" control for one source. Dollars in, whole cents out; negative or non-numeric input never leaves the form. */
export default function CostEditor({ sourceName, costCents, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(costCents === null ? '' : String(costCents / 100));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="cperf-link" onClick={() => setOpen(true)} aria-label={`${costCents === null ? 'Add' : 'Set'} cost for ${sourceName}`}>
        {costCents === null ? 'Add cost' : 'Set cost'}
      </button>
    );
  }

  const save = async () => {
    const dollars = Number(value);
    if (value.trim() === '' || !Number.isFinite(dollars) || dollars < 0) {
      setError('Enter a dollar amount of 0 or more.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(Math.round(dollars * 100));
      setOpen(false);
    } catch {
      // The request failed (network, 4xx or 5xx); the form stays open with the typed value so it can be retried.
      setError('Could not save the cost. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <span className="cperf-cost">
      <label className="visually-hidden" htmlFor={`cost-${sourceName}`}>Cost in dollars for {sourceName}</label>
      <span aria-hidden="true">$</span>
      <input id={`cost-${sourceName}`} type="number" min="0" step="1" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="button" className="cperf-link" onClick={save} disabled={saving}>{saving ? 'Saving' : 'Save'}</button>
      <button type="button" className="cperf-link" onClick={() => { setOpen(false); setError(null); }} disabled={saving}>Cancel</button>
      {error && <span className="cperf-err" role="alert">{error}</span>}
    </span>
  );
}
