import React, { useEffect, useState } from 'react';
import { CLAIMS } from '../../../config/claimsRegistry';
import type { CommercialOffer, CommercialOfferInput, CommercialOfferKind, ServicePriceUnit } from '../../../services/commercialOfferApi';

/**
 * OfferFormModal — the add/edit offer form (React-controlled; no bootstrap JS), mirroring ServiceFormModal so
 * the two admin screens behave the same way. Field ids (`offer-name`, `offer-price-monthly`, ...) are relied
 * on by the tests.
 *
 * Every number is held as TEXT, and '' means "not entered". That distinction is the whole reason this form
 * cannot just bind numbers: `0` is a price (zero, chosen) and `''` is the absence of one, and a form that collapses
 * them would publish a zero the moment someone tabbed through a field.
 */
export interface OfferFormState {
  name: string;
  slug: string;
  summary: string;
  kind: CommercialOfferKind;
  notes: string;
  priceMonthly: string;
  priceUnit: '' | ServicePriceUnit;
  priceOnce: string;
  deposit: string;
  termMonths: string;
  deliveryHoursMonthly: string;
  ladderRank: string;
  /** The published claim this price is, or '' for not published. See PUBLISHED_CLAIMS below. */
  claimKey: string;
}

/**
 * The claims an offer may be tied to, DERIVED from the registry rather than listed here (C0.7 phase 4). Two
 * consequences worth stating: a withdrawn price cannot appear in the dropdown at all, because DO_NOT_PUBLISH is
 * filtered out; and retiring a claim removes the option without anybody editing this file. The backend keeps a
 * mirrored list it cannot import, and a test holds the two equal.
 */
export const PUBLISHED_CLAIMS = CLAIMS
  .filter((c) => c.key.startsWith('pricing.') && c.verification !== 'DO_NOT_PUBLISH')
  .map((c) => ({ key: c.key, wording: c.publicWording }));

const numText = (n: number | null | undefined): string => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');
/** '' -> null (clears the field); anything else -> a number (NaN is caught by offerError before saving). */
const toNum = (s: string): number | null => (s.trim() === '' ? null : Number(s.trim()));

/** The client-side twin of the server's checks, so a bad entry is caught before Save. null = fine. */
export function offerError(f: OfferFormState): string | null {
  const monthly = toNum(f.priceMonthly);
  const once = toNum(f.priceOnce);
  const dep = toNum(f.deposit);
  const term = toNum(f.termMonths);
  const hours = toNum(f.deliveryHoursMonthly);
  const rank = toNum(f.ladderRank);
  for (const [label, v] of [['Recurring price', monthly], ['One-time price', once], ['Deposit', dep], ['Delivery hours a month', hours]] as const) {
    if (v !== null && (!Number.isFinite(v) || v < 0)) return `${label} must be a number of 0 or more.`;
  }
  if (hours !== null && hours > 5000) return 'Delivery hours a month must be 5000 or fewer.';
  // The server rejects this on the MERGED row, so the message is worth saying here too: an amount with no
  // unit cannot be quoted, because "1,500" is not a price and "1,500 a month" is.
  if (monthly !== null && f.priceUnit === '') return 'A recurring price needs a unit: say what it is charged per.';
  if (term !== null && (!Number.isInteger(term) || term < 1 || term > 120)) return 'Term must be a whole number of months from 1 to 120.';
  if (rank !== null && (!Number.isInteger(rank) || rank < 1 || rank > 999)) return 'Ladder position must be a whole number from 1 to 999.';
  return null;
}

export const emptyOfferForm: OfferFormState = {
  name: '', slug: '', summary: '', kind: 'plan', notes: '',
  priceMonthly: '', priceUnit: '', priceOnce: '', deposit: '', termMonths: '', deliveryHoursMonthly: '', ladderRank: '', claimKey: '',
};

export const offerFormFrom = (o: CommercialOffer): OfferFormState => ({
  name: o.name ?? '', slug: o.slug ?? '', summary: o.summary ?? '', kind: o.kind ?? 'plan', notes: o.notes ?? '',
  priceMonthly: numText(o.priceMonthly), priceUnit: o.priceUnit ?? '', priceOnce: numText(o.priceOnce),
  deposit: numText(o.deposit), termMonths: numText(o.termMonths),
  deliveryHoursMonthly: numText(o.deliveryHoursMonthly), ladderRank: numText(o.ladderRank),
  claimKey: o.claimKey ?? '',
});

/** Fields omitted from an EDIT when untouched. Not all numeric - `priceUnit` and `claimKey` are here too. */
const OMIT_IF_UNCHANGED = ['priceMonthly', 'priceUnit', 'priceOnce', 'deposit', 'termMonths', 'deliveryHoursMonthly', 'ladderRank', 'claimKey'] as const;

/**
 * The form -> API body. On an EDIT, an optional field the person did not change is OMITTED rather than sent.
 *
 * This is not a micro-optimization. ServiceFormModal records the reason: an edit opened from incomplete data
 * would otherwise send `null` for every blank field and wipe a stored price that was never on screen.
 */
export const offerInputFrom = (f: OfferFormState, initial?: OfferFormState): CommercialOfferInput => {
  const out: CommercialOfferInput = {
    name: f.name.trim(),
    slug: f.slug.trim() || undefined,
    summary: f.summary.trim() || undefined,
    kind: f.kind,
    notes: f.notes.trim() || undefined,
    priceMonthly: toNum(f.priceMonthly),
    priceUnit: f.priceUnit || null,
    priceOnce: toNum(f.priceOnce),
    deposit: toNum(f.deposit),
    termMonths: toNum(f.termMonths),
    deliveryHoursMonthly: toNum(f.deliveryHoursMonthly),
    ladderRank: toNum(f.ladderRank),
    claimKey: f.claimKey.trim() || null,
  };
  if (initial) for (const k of OMIT_IF_UNCHANGED) if (f[k].trim() === initial[k].trim()) delete out[k];
  return out;
};

interface Props {
  initial: OfferFormState;
  title: string;
  onCancel: () => void;
  onSave: (f: OfferFormState) => void;
  saving: boolean;
}

export default function OfferFormModal({ initial, title, onCancel, onSave, saving }: Props): React.ReactElement {
  const [f, setF] = useState<OfferFormState>(initial);
  const set = (k: keyof OfferFormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  const problem = offerError(f);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal fade show d-block" tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
      style={{ background: 'rgba(0,0,0,.5)' }} onClick={onCancel}>
      <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable" role="document" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header">
            <h5 className="modal-title">{title}</h5>
            <button type="button" className="btn-close" aria-label="Close" onClick={onCancel} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (f.name.trim() && !problem) onSave(f); }}>
            <div className="modal-body">
              <div className="row g-3">
                <div className="col-md-7">
                  <label className="form-label" htmlFor="offer-name">Offer name <span className="text-danger">*</span></label>
                  <input id="offer-name" className="form-control" value={f.name} onChange={set('name')} required maxLength={200} autoFocus />
                </div>
                <div className="col-md-3">
                  <label className="form-label" htmlFor="offer-kind">Kind</label>
                  <select id="offer-kind" className="form-select" value={f.kind} onChange={set('kind')}>
                    <option value="plan">Plan</option>
                    <option value="add_on">Add-on</option>
                  </select>
                </div>
                <div className="col-md-2">
                  <label className="form-label" htmlFor="offer-rank">Position</label>
                  <input id="offer-rank" className="form-control" type="number" min={1} max={999} step={1} inputMode="numeric"
                    value={f.ladderRank} onChange={set('ladderRank')} aria-describedby="offer-rank-help" />
                  <div id="offer-rank-help" className="form-text">Order on the ladder.</div>
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="offer-summary">One line a customer would read</label>
                  <input id="offer-summary" className="form-control" value={f.summary} onChange={set('summary')} maxLength={1000} />
                </div>
                <div className="col-md-6">
                  <label className="form-label" htmlFor="offer-slug">Key <span className="text-secondary small">(leave blank to derive it from the name)</span></label>
                  <input id="offer-slug" className="form-control" value={f.slug} onChange={set('slug')} maxLength={80} placeholder="pilot" aria-describedby="offer-slug-help" />
                  <div id="offer-slug-help" className="form-text">Stable even if the name is reworded. Must be unique.</div>
                </div>

                <div className="col-12">
                  <h6 className="mb-0 mt-1">Price <span className="text-secondary small fw-normal">(leave a field blank if it does not apply. Blank means not priced yet; 0 is a price.)</span></h6>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-price-monthly">Recurring price (USD)</label>
                  <input id="offer-price-monthly" className="form-control" type="number" min={0} step="0.01" inputMode="decimal"
                    value={f.priceMonthly} onChange={set('priceMonthly')} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-price-unit">Charged per</label>
                  <select id="offer-price-unit" className="form-select" value={f.priceUnit} onChange={set('priceUnit')}>
                    <option value="">Not set</option>
                    <option value="month">Month</option>
                    <option value="person">Person</option>
                    <option value="project">Project</option>
                    <option value="hour">Hour</option>
                  </select>
                </div>
                <div className="col-12 col-md-6">
                  <label className="form-label" htmlFor="offer-claim-key">Published as</label>
                  <select id="offer-claim-key" className="form-select" value={f.claimKey} onChange={set('claimKey')}
                    aria-describedby="offer-claim-help">
                    <option value="">Not published</option>
                    {PUBLISHED_CLAIMS.map((c) => (
                      <option key={c.key} value={c.key}>{c.key} ({c.wording})</option>
                    ))}
                  </select>
                  <div id="offer-claim-help" className="form-text">
                    The approved claim this price is shown as publicly. Leave it on Not published until a figure
                    is actually on the site. Withdrawn claims are not offered here.
                  </div>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-deposit">Deposit, once</label>
                  <input id="offer-deposit" className="form-control" type="number" min={0} step="0.01" inputMode="decimal"
                    value={f.deposit} onChange={set('deposit')} aria-describedby="offer-deposit-help" />
                  <div id="offer-deposit-help" className="form-text">Taken once at the start, on top of the recurring price.</div>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-price-once">One-time price</label>
                  <input id="offer-price-once" className="form-control" type="number" min={0} step="0.01" inputMode="decimal"
                    value={f.priceOnce} onChange={set('priceOnce')} aria-describedby="offer-price-once-help" />
                  <div id="offer-price-once-help" className="form-text">For something billed once and never again, with no monthly.</div>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-term">Term (months)</label>
                  <input id="offer-term" className="form-control" type="number" min={1} max={120} step={1} inputMode="numeric"
                    value={f.termMonths} onChange={set('termMonths')} aria-describedby="offer-term-help" />
                  <div id="offer-term-help" className="form-text">Blank = open-ended.</div>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="offer-hours">Delivery hours a month</label>
                  <input id="offer-hours" className="form-control" type="number" min={0} max={5000} step="0.5" inputMode="decimal"
                    value={f.deliveryHoursMonthly} onChange={set('deliveryHoursMonthly')} aria-describedby="offer-hours-help" />
                  <div id="offer-hours-help" className="form-text">Internal only. Never shown to a customer.</div>
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="offer-notes">Internal notes</label>
                  <textarea id="offer-notes" className="form-control" rows={2} value={f.notes} onChange={set('notes')} maxLength={4000} />
                </div>
                {problem && (
                  <div className="col-12">
                    <div className="alert alert-warning py-1 px-2 small mb-0" role="alert" id="offer-form-error">{problem}</div>
                  </div>
                )}
                <div className="col-12">
                  <p className="text-secondary small mb-0">
                    Saving adds this as a <strong>draft</strong>. Nothing quotes from a draft until you publish it.
                  </p>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving || !f.name.trim() || !!problem}>
                {saving ? 'Saving…' : 'Save offer'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
