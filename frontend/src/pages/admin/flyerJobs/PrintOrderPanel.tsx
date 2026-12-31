import React, { useState } from 'react';
import { errorOf, flyerPdfUrl, updatePickup, type Job, type NearbyStore } from '../../../services/flyerJobApi';

/**
 * Order the prints (FJ2): download the 4-up PDF, pick a nearby shop from the fixed list, then order on the shop's own
 * site. The admin pays there; this app never sees a card. Neither chain's official pages say whether someone else may
 * collect an order (checked 2026-12-31), and the UPS Store print site only describes shipping, so the page says to ask.
 */
const CHAIN = { fedex_office: 'FedEx Office', ups_store: 'The UPS Store' } as const;
const mapUrl = (s: NearbyStore): string => `https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=18/${s.lat}/${s.lng}`;

export default function PrintOrderPanel({ job, stores, onSaved }: { job: Job; stores: NearbyStore[]; onSaved: () => void }): React.ReactElement {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const url = await flyerPdfUrl(job.id);
      const a = document.createElement('a');
      a.href = url;
      a.download = `flyers-${job.id.slice(0, 8)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { setMsg('The print file could not be made. Try again.'); } finally { setBusy(false); }
  };
  const pick = async (s: NearbyStore) => {
    try {
      await updatePickup(job.id, { ...job.pickup, store: CHAIN[s.chain], address: s.address ?? `Map: ${s.lat}, ${s.lng}` });
      onSaved();
    } catch (err) { setMsg(errorOf(err) ?? 'The store could not be saved.'); }
  };

  return (
    <div className="fja-panel"><h3>Order the prints</h3>
      <ol className="fja-steps">
        <li><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void download()}>{busy ? 'Making the PDF...' : 'Download the print PDF'}</button>
          <div className="small text-muted mt-1">Four flyers to a letter page, with a few spares. Print in color, single-sided, and ask for them to be cut.</div></li>
        <li>Choose a shop{job.area ? ` near ${job.area}` : ''}.
          {stores.length === 0 ? <div className="small text-muted">This job has no start town. Enter the shop under Pickup.</div> : (
            <><ul className="fja-stores">{stores.map((s) => (
              <li key={`${s.chain}${s.lat}${s.lng}`}>
                <button type="button" className="btn btn-outline-primary btn-sm py-0 me-2" onClick={() => void pick(s)}>Use</button>
                {CHAIN[s.chain]}, <a href={mapUrl(s)} target="_blank" rel="noopener noreferrer">{s.address ?? 'see on map'}</a>, {s.miles} mi
              </li>
            ))}</ul><div className="small text-muted">Straight-line miles. Store list © OpenStreetMap contributors, December 2026, so check that the shop is open.</div></>
          )}</li>
        <li>Order and pay on the shop's site: <a href="https://www.office.fedex.com/" target="_blank" rel="noopener noreferrer">FedEx Office</a> or <a href="https://www.theupsstore.com/tools/find-a-store" target="_blank" rel="noopener noreferrer">The UPS Store</a>.
          <div className="small text-muted">Ask the shop if {job.pickup.name || 'your tasker'} can collect it and what to bring. Neither chain's site says. The UPS Store's print site only describes shipping, so call that store about pickup.</div></li>
        <li>Enter the order number under Pickup below. The tasker sees it on their link.</li>
      </ol>
      {msg && <p className="text-danger small mt-2 mb-0" role="alert">{msg}</p>}
    </div>
  );
}
