import React, { useState } from 'react';
import { createFlyerJob, errorOf, type CreatedJob } from '../../../services/flyerJobApi';
import StopsField from './StopsField';
import { parseStops, stopsProblem } from './stopList';

/**
 * Create a flyer job (FJ1) from a slug prefix (every walk source whose slug starts with it, e.g. "flyer-p") or a list
 * of source ids, plus the pickup details. The answer carries the tasker link ONCE; the page shows the handoff sheet.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export default function CreateFlyerJobForm({ onCreated }: { onCreated: (c: CreatedJob) => void }): React.ReactElement {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'prefix' | 'ids'>('prefix');
  const [prefix, setPrefix] = useState('flyer-p');
  const [ids, setIds] = useState('');
  const [pickup, setPickup] = useState({ name: '', store: '', address: '', order_ref: '', notes: '' });
  const [stopText, setStopText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stops = parseStops(stopText);
  const problem = stopsProblem(stops, 100);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const sources = mode === 'prefix' ? { slug_prefix: prefix.trim().toLowerCase() } : { source_ids: ids.match(UUID) ?? [] };
      onCreated(await createFlyerJob({ name: name.trim(), ...sources, pickup, ...(stops.length > 0 ? { stops } : {}) }));
    } catch (err) {
      setError(errorOf(err) ?? 'The job could not be created. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const field = (key: keyof typeof pickup, label: string) => (
    <div className="col-sm-6">
      <label className="form-label small mb-1" htmlFor={`fj-${key}`}>{label}</label>
      <input id={`fj-${key}`} className="form-control form-control-sm" value={pickup[key]} maxLength={key === 'notes' ? 2000 : 200}
        onChange={(e) => setPickup({ ...pickup, [key]: e.target.value })} />
    </div>
  );

  return (
    <form className="fja-panel" onSubmit={submit}>
      <h2>Job from cards you already have</h2>
      <div className="row g-2">
        <div className="col-12">
          <label className="form-label small mb-1" htmlFor="fj-name">Job name</label>
          <input id="fj-name" className="form-control form-control-sm" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="Round 1, Plano and Richardson" />
        </div>
        <div className="col-12">
          <div className="btn-group btn-group-sm" role="group" aria-label="Choose cards by">
            <button type="button" className={`btn ${mode === 'prefix' ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setMode('prefix')}>Slug prefix</button>
            <button type="button" className={`btn ${mode === 'ids' ? 'btn-primary' : 'btn-outline-primary'}`} onClick={() => setMode('ids')}>Source ids</button>
          </div>
        </div>
        {mode === 'prefix' ? (
          <div className="col-12">
            <label className="form-label small mb-1" htmlFor="fj-prefix">Every source whose slug starts with</label>
            <input id="fj-prefix" className="form-control form-control-sm" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
          </div>
        ) : (
          <div className="col-12">
            <label className="form-label small mb-1" htmlFor="fj-ids">Source ids, one per line (in flyer order)</label>
            <textarea id="fj-ids" className="form-control form-control-sm" rows={4} value={ids} onChange={(e) => setIds(e.target.value)} />
          </div>
        )}
        <div className="col-12"><StopsField id="fj-stops" label="Planned stops (optional). Stop 1 goes with the first card." value={stopText} onChange={setStopText} problem={problem} /></div>
        {field('name', 'Pickup name')}
        {field('store', 'Pickup store')}
        {field('address', 'Pickup address')}
        {field('order_ref', 'Order reference')}
        {field('notes', 'Notes for the tasker')}
      </div>
      {error && <p className="text-danger small mt-2 mb-0" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-sm mt-3" disabled={busy || !name.trim() || problem !== null}>{busy ? 'Creating...' : 'Create job'}</button>
    </form>
  );
}
