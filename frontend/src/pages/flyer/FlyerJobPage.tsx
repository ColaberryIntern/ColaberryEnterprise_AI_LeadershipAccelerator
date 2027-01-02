import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getTaskerJob, statusOf, type DropReply, type TaskerJob } from '../../services/flyerJobApi';
import FlyerCard from './FlyerCard';
import { applyReply, flyerLabel, nextStop, progressLabel, progressPct } from './flyerView';
import './flyerJob.css';

/**
 * /flyer/:token, the tasker's private job link (FJ1). Works in any phone browser with no login or install. Shows the
 * job, where to pick up the flyers, "X of N placed", and one row per card. Standalone: no site chrome, no tracker.
 * An unknown or malformed link shows "This link does not work" (the API answers a bare 404 and says nothing more).
 */
type State = { kind: 'loading' } | { kind: 'ready'; job: TaskerJob } | { kind: 'gone' } | { kind: 'error' };

export default function FlyerJobPage(): React.ReactElement {
  const { token = '' } = useParams();
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', job: await getTaskerJob(token) });
    } catch (err) {
      setState(statusOf(err) === 404 ? { kind: 'gone' } : { kind: 'error' });
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const onReply = (reply: DropReply) => setState((s) => (s.kind === 'ready' ? { kind: 'ready', job: applyReply(s.job, reply) } : s));

  if (state.kind === 'loading') return <main className="flyer-job"><p className="fj-state">Loading your job...</p></main>;
  if (state.kind === 'gone') {
    return <main className="flyer-job"><div className="fj-state"><h1>This link does not work</h1><p>Check the link you were sent, or ask the person who hired you for a new one.</p></div></main>;
  }
  if (state.kind === 'error') {
    return (
      <main className="flyer-job"><div className="fj-state">
        <h1>Your job did not load</h1>
        <button type="button" className="fj-btn fj-primary" onClick={() => void load()}>Try again</button>
      </div></main>
    );
  }

  const { job } = state;
  const { pickup } = job;
  const next = job.status === 'open' ? nextStop(job.cards) : null;
  const hasPickup = Boolean(pickup.name || pickup.store || pickup.address || pickup.order_ref || pickup.notes);
  return (
    <main className="flyer-job">
      <header className="fj-head">
        <p className="fj-eyebrow">Flyer job</p>
        <h1>{job.name}</h1>
        <p className="fj-progress" aria-live="polite">{progressLabel(job.progress)}</p>
        <div className="fj-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPct(job.progress)}>
          <span style={{ width: `${progressPct(job.progress)}%` }} />
        </div>
        {job.status === 'complete' && <p className="fj-done">Every card is done. Thank you.</p>}
        {job.status === 'paid' && <p className="fj-done">This job is closed and paid.</p>}
      </header>
      {hasPickup && (
        <section className="fj-pickup" aria-label="Pickup">
          <h2>Pickup</h2>
          <dl>
            {pickup.store && <><dt>Store</dt><dd>{pickup.store}</dd></>}
            {pickup.address && <><dt>Address</dt><dd>{pickup.address}</dd></>}
            {pickup.name && <><dt>Name</dt><dd>{pickup.name}</dd></>}
            {pickup.order_ref && <><dt>Order</dt><dd>{pickup.order_ref}</dd></>}
            {pickup.notes && <><dt>Notes</dt><dd>{pickup.notes}</dd></>}
          </dl>
        </section>
      )}
      {next?.card.stop && (
        <section className="fj-next" aria-label="Next stop">
          <h2>Next stop: number {next.number}</h2>
          <p className="fj-next-name">{next.card.stop.name}</p>
          {next.card.stop.address !== next.card.stop.name && <p className="fj-next-addr">{next.card.stop.address}</p>}
          <p className="fj-hint">Post flyer {flyerLabel(next.card)} here.</p>
          <a className="fj-btn fj-primary fj-go" href={next.card.stop.directions_url} target="_blank" rel="noopener noreferrer">Take me there</a>
          <p className="fj-hint">Opens directions in your maps app. Come back to this page when you arrive.</p>
        </section>
      )}
      <section aria-label="Cards">
        <h2 className="fj-h2">Your cards</h2>
        <p className="fj-hint">At each place: tap a card, tap "I'm here", take a photo of the posted flyer, pick the type of place, then Save. Keep each flyer at least 150 m from the others.</p>
        <ol className="fj-cards">
          {job.cards.map((c, i) => <FlyerCard key={c.card_id} token={token} card={c} index={i} placeTypes={job.place_types} onReply={onReply} />)}
        </ol>
      </section>
    </main>
  );
}
