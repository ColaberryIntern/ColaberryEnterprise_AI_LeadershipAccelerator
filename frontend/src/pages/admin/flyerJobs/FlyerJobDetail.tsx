import React, { useCallback, useEffect, useState } from 'react';
import {
  dropPhotoUrl, getFlyerJob, markJobPaid, newJobLink, updatePickup, errorOf, type AdminDrop, type AdminJobView, type CreatedJob, type Pickup,
} from '../../../services/flyerJobApi';
import FlyerPinMap from './FlyerPinMap';
import HandoffSheet from './HandoffSheet';
import PickupCheckPanel from './PickupCheckPanel';
import PrintOrderPanel from './PrintOrderPanel';
import StopsPanel from './StopsPanel';
import { centralTime, dollars, outcomeLabel, placeLabel, REJECT_LABELS, statusLabel } from './flyerJobFormat';

/** The admin job view (FJ1): progress, pickup (editable), mark paid, the pin view, and every drop with its photo. */
function DropPhoto({ jobId, drop }: { jobId: string; drop: AdminDrop }): React.ReactElement | null {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!drop.has_photo) return null;
  if (url) return <a href={url} target="_blank" rel="noopener noreferrer"><img className="fja-photo" src={url} alt={`Drop photo for ${drop.code}`} /></a>;
  return (
    <button type="button" className="btn btn-link btn-sm p-0" onClick={() => { dropPhotoUrl(jobId, drop.id).then(setUrl, () => setFailed(true)); }}>
      {failed ? 'Photo unavailable' : 'Show photo'}
    </button>
  );
}

function PickupEditor({ id, pickup, onSaved }: { id: string; pickup: Pickup; onSaved: () => void }): React.ReactElement {
  const [v, setV] = useState({ name: pickup.name ?? '', store: pickup.store ?? '', address: pickup.address ?? '', order_ref: pickup.order_ref ?? '', notes: pickup.notes ?? '' });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    try { await updatePickup(id, v); setMsg('Saved.'); onSaved(); } catch (err) { setMsg(errorOf(err) ?? 'Could not save.'); }
  };
  return (
    <div className="row g-2">
      {(['name', 'store', 'address', 'order_ref', 'notes'] as const).map((k) => (
        <div className="col-sm-6" key={k}>
          <label className="form-label small mb-1" htmlFor={`fjp-${k}`}>{{ name: 'Pickup name', store: 'Store', address: 'Address', order_ref: 'Order reference', notes: 'Notes' }[k]}</label>
          <input id={`fjp-${k}`} className="form-control form-control-sm" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
        </div>
      ))}
      <div className="col-12"><button type="button" className="btn btn-outline-primary btn-sm" onClick={() => void save()}>Save pickup</button> <span className="small text-muted">{msg}</span></div>
    </div>
  );
}

export default function FlyerJobDetail({ id, onBack }: { id: string; onBack: () => void }): React.ReactElement {
  const [view, setView] = useState<AdminJobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<CreatedJob | null>(null);
  const load = useCallback(async () => {
    try { setView(await getFlyerJob(id)); setError(null); } catch (err) { setError(errorOf(err) ?? 'The job could not load.'); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="fja-panel"><p className="text-danger">{error}</p><button type="button" className="btn btn-link btn-sm" onClick={onBack}>Back to jobs</button></div>;
  if (!view) return <p className="text-muted">Loading...</p>;
  const { job, progress } = view;
  const index = new Map(view.cards.map((c, i) => [c.card_id, i + 1]));
  const pins = view.drops.filter((d) => d.outcome === 'verified' && d.lat !== null && d.lng !== null)
    .map((d) => ({ id: d.id, label: String(index.get(d.card_id) ?? ''), lat: d.lat as number, lng: d.lng as number }));
  const pay = async () => {
    if (!window.confirm('Mark this job paid? Photos are deleted 90 days after this date.')) return;
    try { await markJobPaid(id); await load(); } catch (err) { setError(errorOf(err) ?? 'Could not mark paid.'); }
  };

  const relink = async () => {
    if (!window.confirm('Make a new tasker link? The old link stops working right away.')) return;
    try { setLink(await newJobLink(id)); } catch (err) { setError(errorOf(err) ?? 'The new link could not be made.'); }
  };
  const status = statusLabel({ status: job.status, verified: progress.verified, total: progress.total });

  if (link) return <HandoffSheet created={link} onClose={() => { setLink(null); void load(); }} />;
  return (
    <div className="fja-detail">
      <button type="button" className="btn btn-link btn-sm px-0 align-self-start" onClick={onBack}>Back to jobs</button>
      <div className="fja-panel">
        <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap">
          <div>
            <h2 className="mb-1">{job.name}</h2>
            <p className="fja-big mb-0">{progress.verified} of {progress.total} placed{progress.skipped ? `, ${progress.skipped} skipped` : ''}</p>
            <p className="small text-muted mb-0">{status}{job.paid_at ? `, paid ${centralTime(job.paid_at)}` : ''}{job.budget_cents !== null ? `. Budget ${dollars(job.budget_cents)}` : ''}</p>
          </div>
          {job.status !== 'paid' && <span className="d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void relink()}>New tasker link</button>
            <button type="button" className={`btn btn-sm ${job.status === 'complete' ? 'btn-success' : 'btn-outline-success'}`} onClick={() => void pay()}>Mark paid</button>
          </span>}
        </div>
        {job.status === 'complete' && <p className="small mb-0 mt-2">Look over the pins and photos, approve the hours in TaskRabbit, then mark it paid. Nothing is paid automatically.</p>}
      </div>
      {job.status === 'open' && <PrintOrderPanel job={job} stores={view.nearby_stores} onSaved={() => void load()} />}
      {job.status === 'open' && <PickupCheckPanel job={job} />}
      <StopsPanel view={view} onSaved={() => void load()} />
      <div className="fja-panel"><h3>Pins</h3><FlyerPinMap pins={pins} box={view.box} /></div>
      <div className="fja-panel"><h3>Drops</h3>
        {view.drops.length === 0 ? <p className="text-muted small mb-0">No drops yet.</p> : (
          <div className="table-responsive"><table className="table table-sm align-middle mb-0">
            <thead><tr><th scope="col">#</th><th scope="col">Card</th><th scope="col">Outcome</th><th scope="col">Place</th><th scope="col">Time (CT)</th><th scope="col">Photo</th></tr></thead>
            <tbody>{view.drops.map((d) => (
              <tr key={d.id}>
                <td>{index.get(d.card_id)}</td>
                <td>{d.source_name}<div className="small text-muted">{d.code}</div></td>
                <td><span className={`fja-out fja-${d.outcome}`}>{outcomeLabel(d.outcome)}</span>
                  {d.reject_reason && <div className="small text-muted">{REJECT_LABELS[d.reject_reason] ?? d.reject_reason}</div>}
                  {d.skip_reason && <div className="small text-muted">{d.skip_reason}</div>}</td>
                <td>{placeLabel(d.place_type)}</td>
                <td className="small">{centralTime(d.created_at)}</td>
                <td><DropPhoto jobId={id} drop={d} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <div className="fja-panel"><h3>Pickup</h3><PickupEditor key={JSON.stringify(job.pickup)} id={id} pickup={job.pickup} onSaved={() => void load()} /></div>
    </div>
  );
}
