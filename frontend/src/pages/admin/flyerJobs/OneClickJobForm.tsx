import React, { useEffect, useState } from 'react';
import { createOneClickJob, errorOf, getFlyerOptions, statusOf, WRONG_LOGIN, type CreatedJob, type FlyerOptions } from '../../../services/flyerJobApi';
import StopsField from './StopsField';
import { parseStops, stopsProblem } from './stopList';

/**
 * The one-click flyer job (FJ2): start town, the planned stops (FJ4) or how many boards of each kind, budget, and who
 * picks up the print. With stops pasted, each stop gets one flyer and the kinds of place are not asked. One
 * click makes the tracked cards, the job and the tasker link. request_id is minted once per form and kept on a failure,
 * so clicking again finishes the same job instead of making a second one.
 */
const START_MIX: Record<string, number> = { auto_parts: 8, shipping: 6, grocery: 6, coffee_shop: 4, laundromat: 2, coworking: 3, library: 1 };

export function newRequestId(): string {
  const b = Array.from(window.crypto.getRandomValues(new Uint8Array(16)));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return b.map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('');
}

interface Props { onCreated: (c: CreatedJob) => void; onExisting: (id: string) => void }

export default function OneClickJobForm({ onCreated, onExisting }: Props): React.ReactElement {
  const [options, setOptions] = useState<FlyerOptions | null>(null);
  const [requestId] = useState(newRequestId);
  const [town, setTown] = useState('Plano');
  const [mix, setMix] = useState<Record<string, number>>(START_MIX);
  const [stopText, setStopText] = useState('');
  const [budget, setBudget] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getFlyerOptions().then(setOptions, (err) => setError(statusOf(err) === 403 ? WRONG_LOGIN : 'The form could not load. Refresh the page.')); }, []);

  const rows = (options?.place_types ?? []).map((p) => ({ ...p, count: mix[p.key] ?? 0 }));
  const stops = parseStops(stopText);
  const problem = stopsProblem(stops, options?.max_boards ?? stops.length);
  const boards = stops.length || rows.reduce((n, r) => n + r.count, 0);
  const tooMany = options !== null && boards > options.max_boards;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const out = await createOneClickJob({
        request_id: requestId, town, stops, mix: stops.length > 0 ? [] : rows.filter((r) => r.count > 0).map((r) => ({ place_type: r.key, count: r.count })),
        budget_cents: budget.trim() ? Math.round(Number(budget) * 100) : null, pickup_name: name.trim(),
      });
      if ('existing' in out) onExisting(out.job.id); else onCreated(out);
    } catch (err) {
      setError(errorOf(err) ?? 'The job could not be created. Click again: nothing is made twice.');
      setBusy(false);
    }
  };

  return (
    <form className="fja-panel" onSubmit={submit}>
      <h2>Create flyer job</h2>
      <div className="row g-2">
        <div className="col-sm-4">
          <label className="form-label small mb-1" htmlFor="fjo-town">Tasker starts in</label>
          <select id="fjo-town" className="form-select form-select-sm" value={town} onChange={(e) => setTown(e.target.value)}>
            {(options?.towns ?? [town]).map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="col-sm-4">
          <label className="form-label small mb-1" htmlFor="fjo-budget">Budget in dollars (optional)</label>
          <input id="fjo-budget" className="form-control form-control-sm" type="number" min={0} max={10000} step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </div>
        <div className="col-sm-4">
          <label className="form-label small mb-1" htmlFor="fjo-name">Pickup name (optional)</label>
          <input id="fjo-name" className="form-control form-control-sm" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Who collects the prints" />
        </div>
      </div>
      <div className="mt-3"><StopsField id="fjo-stops" label="Planned stops (one flyer each)" value={stopText} onChange={setStopText} problem={problem} /></div>
      {stops.length === 0 && <fieldset className="fja-mix mt-3">
        <legend className="form-label small mb-1">No stops? The tasker chooses the places. Boards at each kind of place:</legend>
        {rows.map((r) => (
          <label key={r.key} htmlFor={`fjo-${r.key}`}>{r.label}
            <input id={`fjo-${r.key}`} className="form-control form-control-sm" type="number" min={0} max={options?.max_boards} value={r.count}
              onChange={(e) => setMix({ ...mix, [r.key]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
          </label>
        ))}
      </fieldset>}
      {tooMany && stops.length === 0 && <p className="text-danger small mt-2 mb-0" role="alert">A job holds at most {options?.max_boards} boards.</p>}
      {error && <p className="text-danger small mt-2 mb-0" role="alert">{error}</p>}
      <button type="submit" className="btn btn-primary btn-sm mt-3" disabled={busy || !options || boards === 0 || tooMany}>
        {busy ? 'Creating...' : `Create job with ${boards} board${boards === 1 ? '' : 's'}`}
      </button>
    </form>
  );
}
