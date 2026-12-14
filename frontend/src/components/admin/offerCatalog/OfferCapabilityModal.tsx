import React, { useEffect, useState } from 'react';
import type { CommercialOffer, CommercialOfferLink } from '../../../services/commercialOfferApi';
import type { ServiceOffering } from '../../../services/serviceCatalogApi';

/**
 * OfferCapabilityModal — which capabilities this offer delivers.
 *
 * TICKING A BOX HERE IS A HUMAN DECISION, and the wording says so. The stored link is written `confirmed`
 * with the person recorded, because the alternative — a mapping that reads as agreed when nobody agreed —
 * would attach an offer's hour budget to the wrong work and carry a margin nobody checked. The first draft of
 * this mapping was one engineer's reading of 23 capability names, which is exactly why it needed a person.
 *
 * UNTICKING IS A REFUSAL, NOT A DELETION. The link is kept as `rejected`, so a pairing already judged wrong
 * is on the record and is not proposed back later. The footnote says that too, because a checkbox that
 * silently means "record a refusal" is a checkbox that will surprise someone.
 *
 * AN EMPTY SELECTION IS A REAL ANSWER. Project management, weekly classes and a data-protection pack are
 * things we charge for and none of them is a capability a contracting officer would match against.
 */
interface Props {
  offer: CommercialOffer;
  capabilities: ServiceOffering[];
  links: CommercialOfferLink[];
  saving: boolean;
  onCancel: () => void;
  onSave: (serviceOfferingIds: string[]) => void;
}

export default function OfferCapabilityModal({
  offer, capabilities, links, saving, onCancel, onSave,
}: Props): React.ReactElement {
  const confirmed = links.filter((l) => l.offerId === offer.id && l.state === 'confirmed').map((l) => l.serviceOfferingId);
  const [picked, setPicked] = useState<string[]>(confirmed);
  const toggle = (id: string): void =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const dropping = confirmed.filter((id) => !picked.includes(id)).length;

  return (
    <div className="modal fade show d-block" tabIndex={-1} role="dialog" aria-modal="true"
      aria-label={`Capabilities for ${offer.name}`} style={{ background: 'rgba(0,0,0,.5)' }} onClick={onCancel}>
      <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">What “{offer.name}” delivers</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onCancel} />
          </div>
          <div className="modal-body">
            <p className="text-secondary small">
              Tick the capabilities this offer delivers. Ticking a box records <strong>your</strong> decision
              against it, with your name. Leaving every box clear is a real answer: some offers map to no
              capability at all.
            </p>
            {capabilities.length === 0 ? (
              <div className="alert alert-light border mb-0" role="status">
                No capabilities to choose from in this workspace.
              </div>
            ) : (
              <div className="row g-2">
                {capabilities.map((c) => (
                  <div className="col-md-6" key={c.id}>
                    <div className="form-check">
                      <input className="form-check-input" type="checkbox" id={`offer-cap-${c.id}`}
                        checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                      <label className="form-check-label small" htmlFor={`offer-cap-${c.id}`}>
                        {c.name}
                        {c.category && <span className="text-secondary"> · {c.category}</span>}
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {dropping > 0 && (
              <div className="alert alert-warning py-1 px-2 small mt-3 mb-0" role="alert" id="offer-cap-dropping">
                {dropping === 1 ? 'One capability you are unticking' : `${dropping} capabilities you are unticking`} will be
                recorded as decided against, not deleted, so the judgement stays on the record.
              </div>
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => onSave(picked)} disabled={saving}>
              {saving ? 'Saving…' : 'Save capabilities'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
