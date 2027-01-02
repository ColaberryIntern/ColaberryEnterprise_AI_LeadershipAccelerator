import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { CreatedJob } from '../../../services/flyerJobApi';
import { flyerLabel } from '../../flyer/flyerView';

/**
 * The printable tasker handoff sheet (FJ1): one letter page with the job name, a QR that opens the tasker's job link,
 * the pickup details, and every card with a checkbox column. Ali hands it over in person.
 *
 * Only available right after creation: the link token is stored as a hash, so the QR cannot be rebuilt later. The QR
 * SVG comes from our own backend (qrcode package) and is shown through an <img> data URL, never injected as markup.
 * The sheet is also portaled straight under <body> (hidden on screen). Printing adds a body class for the duration of
 * the print, and the print CSS then shows ONLY that copy, so the page prints as one clean sheet and no other page's
 * printing changes.
 */
export const PRINTING_CLASS = 'fjh-printing';

export function printHandoff(win: Window = window): void {
  const body = win.document.body;
  body.classList.add(PRINTING_CLASS);
  const done = () => { body.classList.remove(PRINTING_CLASS); win.removeEventListener('afterprint', done); };
  win.addEventListener('afterprint', done);
  win.print();
}

export default function HandoffSheet({ created, onClose }: { created: CreatedJob; onClose: () => void }): React.ReactElement {
  const { job, link, qr_svg: qr, card_list: cards } = created;
  const pickup = job.pickup;
  const planned = cards.some((c) => c.stop);
  useEffect(() => () => { document.body.classList.remove(PRINTING_CLASS); }, []);
  const sheet = (
    <article className="fjh-sheet">
      <header className="fjh-top">
        <div>
          <p className="fjh-eyebrow">Flyer job</p>
          <h2>{job.name}</h2>
          <dl>
            {pickup.store && <><dt>Pick up at</dt><dd>{pickup.store}</dd></>}
            {pickup.name && <><dt>Name</dt><dd>{pickup.name}</dd></>}
            {pickup.address && <><dt>Address</dt><dd>{pickup.address}</dd></>}
            {pickup.order_ref && <><dt>Order</dt><dd>{pickup.order_ref}</dd></>}
            {pickup.notes && <><dt>Notes</dt><dd>{pickup.notes}</dd></>}
          </dl>
          <ol className="fjh-steps">
            <li>Scan the code with your phone camera to open your job.</li>
            <li>{planned ? 'Follow the stops in order. Tap "Take me there" for directions. Each flyer has its label in the bottom corner. ' : ''}At each place: tap the card, tap "I'm here", photograph the posted flyer, pick the place type, Save.</li>
            <li>Keep each flyer at least 150 m from the others. {planned ? 'If a place says no, post it nearby or tap "Refused / skip".' : 'Tap "Refused / skip" if a place says no.'}</li>
          </ol>
        </div>
        <img className="fjh-qr" alt="QR code that opens your job link" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`} />
      </header>
      <table className="fjh-cards">
        <thead><tr><th scope="col" aria-label="Done" /><th scope="col">#</th><th scope="col">{planned ? 'Stop' : 'Card'}</th><th scope="col">{planned ? 'Flyer' : 'Code'}</th></tr></thead>
        <tbody>
          {cards.map((c, i) => (
            <tr key={c.code}><td><span className="fjh-box" /></td><td>{i + 1}</td><td>{c.stop ? <><strong>{c.stop.name}</strong>{c.stop.address !== c.stop.name && <>, {c.stop.address}</>}</> : c.source_name}</td><td>{planned ? flyerLabel(c) : c.code}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="fjh-foot">{cards.length} cards. Keep this sheet private: the code opens your job.</p>
    </article>
  );
  return (
    <section className="fjh-wrap" aria-label="Handoff sheet">
      <div className="fjh-noprint fjh-actions">
        <p><strong>Tasker link ready.</strong> It is shown only once. Print the handoff sheet now, or copy the link. If you lose it, open the job and make a new one.</p>
        <input className="form-control form-control-sm" readOnly value={link} aria-label="Tasker link" onFocus={(e) => e.currentTarget.select()} />
        <div className="d-flex gap-2 mt-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => printHandoff()}>Print handoff sheet</button>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Done</button>
        </div>
      </div>
      {sheet}
      {createPortal(<div className="fjh-print-root">{sheet}</div>, document.body)}
    </section>
  );
}
