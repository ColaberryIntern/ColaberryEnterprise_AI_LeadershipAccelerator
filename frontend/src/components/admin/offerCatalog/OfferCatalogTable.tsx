import React from 'react';
import type { CommercialOffer, CommercialOfferLink } from '../../../services/commercialOfferApi';
import type { ServiceOffering } from '../../../services/serviceCatalogApi';

/**
 * OfferCatalogTable — the price list as a table, with each offer's confirmed capabilities beneath its name.
 *
 * A BLANK PRICE IS SHOWN AS "Not priced", NEVER AS A DASH OR A ZERO. The whole catalog starts empty, so most
 * cells are blank on day one, and a dash reads as "nothing to charge" where the truth is "nobody has decided
 * yet". The proposal drafter makes the same distinction: it writes a placeholder rather than inventing a
 * number, and this table must not contradict it.
 *
 * Internal figures (the delivery hour budget) are marked as internal in the header rather than being hidden,
 * because this screen is behind the program gate and the person reading it is the person setting the margin.
 */

/** A money cell. `null` is "Not priced", and `0` is a real price of zero — they must never render the same. */
export function money(v: number | null | undefined): string {
  if (v === null || v === undefined) return 'Not priced';
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/** The recurring price with its unit, which is the only form in which a recurring price means anything. */
export function recurring(o: CommercialOffer): string {
  if (o.priceMonthly === null || o.priceMonthly === undefined) return 'Not priced';
  return o.priceUnit ? `${money(o.priceMonthly)} / ${o.priceUnit}` : `${money(o.priceMonthly)} (no unit set)`;
}

const STATUS_CLASS: Record<string, string> = {
  draft: 'bg-secondary',
  active: 'bg-success',
  retired: 'bg-light text-dark border',
};

interface Props {
  offers: CommercialOffer[];
  links: CommercialOfferLink[];
  capabilities: ServiceOffering[];
  busyId: string | null;
  onEdit: (o: CommercialOffer) => void;
  onPublish: (o: CommercialOffer) => void;
  onRetire: (o: CommercialOffer) => void;
  onDraft: (o: CommercialOffer) => void;
  onEditCapabilities: (o: CommercialOffer) => void;
}

export default function OfferCatalogTable({
  offers, links, capabilities, busyId, onEdit, onPublish, onRetire, onDraft, onEditCapabilities,
}: Props): React.ReactElement {
  const nameById = new Map(capabilities.map((c) => [c.id, c.name]));
  // Only CONFIRMED links are shown as what an offer delivers. A `suggested` row is a proposal nobody has
  // agreed to, and a `rejected` one is a refusal on the record; showing either as a delivered capability
  // would be the exact misreading the link state exists to prevent.
  const confirmedFor = (offerId: string): string[] =>
    links
      .filter((l) => l.offerId === offerId && l.state === 'confirmed')
      .map((l) => nameById.get(l.serviceOfferingId) ?? 'a capability outside this workspace')
      .sort();

  if (offers.length === 0) {
    return (
      <div className="alert alert-light border" role="status">
        <strong>No offers yet.</strong> Nothing can be quoted from this catalog until an offer is added and
        published. Prices live only here, never in the code.
      </div>
    );
  }

  return (
    <div className="table-responsive">
      <table className="table table-hover align-middle mb-0">
        <thead className="table-light">
          <tr>
            <th scope="col">Offer</th>
            <th scope="col">Kind</th>
            <th scope="col">Recurring</th>
            <th scope="col">Deposit</th>
            <th scope="col">One-time</th>
            <th scope="col">Term</th>
            <th scope="col">Hours / mo <span className="text-secondary fw-normal small">(internal)</span></th>
            <th scope="col">Status</th>
            <th scope="col" className="text-end">Actions</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => {
            const caps = confirmedFor(o.id);
            const busy = busyId === o.id;
            return (
              <tr key={o.id}>
                <td>
                  <div className="fw-semibold">{o.name}</div>
                  <div className="text-secondary small"><code>{o.slug}</code></div>
                  {o.summary && <div className="text-secondary small">{o.summary}</div>}
                  <div className="small mt-1">
                    {caps.length === 0
                      ? <span className="text-secondary">No capability mapped</span>
                      : caps.map((c) => <span key={c} className="badge bg-light text-dark border me-1 mb-1">{c}</span>)}
                  </div>
                </td>
                <td><span className="badge bg-light text-dark border">{o.kind === 'add_on' ? 'Add-on' : 'Plan'}</span></td>
                <td>{recurring(o)}</td>
                <td>{money(o.deposit)}</td>
                <td>{money(o.priceOnce)}</td>
                <td>{o.termMonths === null || o.termMonths === undefined ? 'Open-ended' : `${o.termMonths} mo`}</td>
                <td>{o.deliveryHoursMonthly === null || o.deliveryHoursMonthly === undefined ? 'Not set' : o.deliveryHoursMonthly}</td>
                <td><span className={`badge ${STATUS_CLASS[o.status] ?? 'bg-light text-dark border'}`}>{o.status}</span></td>
                <td className="text-end">
                  <div className="d-flex gap-1 justify-content-end flex-wrap">
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onEdit(o)} disabled={busy}>Edit</button>
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onEditCapabilities(o)} disabled={busy}>Capabilities</button>
                    {o.status !== 'active' && (
                      <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => onPublish(o)} disabled={busy}>Publish</button>
                    )}
                    {o.status === 'active' && (
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => onDraft(o)} disabled={busy}>Unpublish</button>
                    )}
                    {o.status !== 'retired' && (
                      <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => onRetire(o)} disabled={busy}>Retire</button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
