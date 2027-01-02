import React, { useState } from 'react';
import { errorOf, saveStops, type AdminJobView } from '../../../services/flyerJobApi';
import StopsField from './StopsField';
import { outcomeLabel, placeLabel } from './flyerJobFormat';
import { osmLink } from './pinLayout';
import { parseStops, stopsProblem, stopsToText } from './stopList';

/** Planned against placed, card by card (FJ4), and the box to add or change the plan on a job that is not paid. */
export default function StopsPanel({ view, onSaved }: { view: AdminJobView; onSaved: () => void }): React.ReactElement {
  const { job, cards, drops } = view;
  const planned = cards.some((c) => c.stop);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stops = parseStops(text);
  const problem = stopsProblem(stops, cards.length);
  const save = async () => {
    setBusy(true);
    setError(null);
    try { await saveStops(job.id, stops); setEditing(false); onSaved(); } catch (err) { setError(errorOf(err) ?? 'The stops could not be saved. Try again.'); }
    setBusy(false);
  };
  const edit = () => { setText(stopsToText(cards.map((c) => c.stop))); setError(null); setEditing(true); };

  return (
    <div className="fja-panel">
      <div className="d-flex justify-content-between align-items-center gap-2">
        <h3 className="mb-0">Planned stops</h3>
        {!editing && job.status !== 'paid' && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={edit}>{planned ? 'Edit stops' : 'Add stops'}</button>}
      </div>
      {editing ? (
        <div className="mt-2">
          <StopsField id="fjs-edit" label={`Stops for this job's ${cards.length} flyers. Stop 1 goes with flyer 1.`} value={text} onChange={setText} problem={problem ?? error} />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || problem !== null || (stops.length === 0 && !planned)} onClick={() => void save()}>
            {busy ? 'Saving...' : stops.length === 0 && planned ? 'Remove all stops' : `Save ${stops.length} stop${stops.length === 1 ? '' : 's'}`}
          </button>{' '}
          <button type="button" className="btn btn-link btn-sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </div>
      ) : !planned ? <p className="text-muted small mb-0 mt-2">No planned stops, so the tasker chooses the places.</p> : (
        <div className="table-responsive mt-2"><table className="table table-sm align-middle mb-0">
          <thead><tr><th scope="col">#</th><th scope="col">Planned</th><th scope="col">What happened</th></tr></thead>
          <tbody>{cards.map((c, i) => {
            const drop = drops.find((d) => d.card_id === c.card_id && d.outcome !== 'rejected');
            return (
              <tr key={c.card_id}>
                <td>{i + 1}</td>
                <td>{c.stop ? <><a href={c.stop.directions_url} target="_blank" rel="noopener noreferrer">{c.stop.name}</a><div className="small text-muted">{c.stop.address}</div></> : <span className="text-muted">Tasker chooses</span>}</td>
                <td>{drop ? <><span className={`fja-out fja-${drop.outcome}`}>{outcomeLabel(drop.outcome)}</span>
                  {drop.place_type && <> {placeLabel(drop.place_type)}</>}
                  {drop.lat !== null && drop.lng !== null && <> <a className="small" href={osmLink(drop.lat, drop.lng)} target="_blank" rel="noopener noreferrer">See where</a></>}</>
                  : <span className="text-muted small">Not yet</span>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </div>
  );
}
