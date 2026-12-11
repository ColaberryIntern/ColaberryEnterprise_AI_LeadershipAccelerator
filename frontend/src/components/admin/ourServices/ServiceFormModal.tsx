import React, { useEffect, useState } from 'react';
import type { ServiceOffering, ServiceOfferingInput, ServicePriceUnit } from '../../../services/factoryApi';

/**
 * ServiceFormModal - the add/edit service modal (React-controlled; no bootstrap JS). Moved unchanged out of
 * AdminGovServicesPage so the page can stay a thin composer. The field ids (svc-name, svc-keywords, ...) are
 * relied on by the page tests.
 */
export interface FormState {
  name: string; category: string; description: string; keywords: string; naicsCodes: string; pscCodes: string; pastPerformance: string; owner: string;
  /** Marketplace Intake MK1.1 pricing + delivery, held as typed text; '' = not priced yet (sent as null). */
  priceMin: string; priceMax: string; priceUnit: '' | ServicePriceUnit; typicalWeeks: string; demoUrl: string;
  deposit: string;
}

const parseList = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const joinList = (xs: string[] | null | undefined): string => (xs && xs.length ? xs.join(', ') : '');
const numText = (n: number | null | undefined): string => (typeof n === 'number' && Number.isFinite(n) ? String(n) : '');
/** '' -> null (clears the field); anything else -> a number (NaN is caught by priceError before saving). */
const toNum = (s: string): number | null => (s.trim() === '' ? null : Number(s.trim()));

/** The client-side twin of the server's pricing check, so a bad range is caught before Save. null = fine. */
export function priceError(f: FormState): string | null {
  const min = toNum(f.priceMin); const max = toNum(f.priceMax); const weeks = toNum(f.typicalWeeks); const dep = toNum(f.deposit);
  if ((min !== null && (!Number.isFinite(min) || min < 0)) || (max !== null && (!Number.isFinite(max) || max < 0))) return 'Prices must be numbers of 0 or more.';
  if (dep !== null && (!Number.isFinite(dep) || dep < 0)) return 'Deposit must be a number of 0 or more.';
  if (min !== null && max !== null && min > max) return 'Minimum price cannot be more than the maximum price.';
  if (weeks !== null && (!Number.isInteger(weeks) || weeks < 1 || weeks > 260)) return 'Typical weeks must be a whole number from 1 to 260.';
  if (f.demoUrl.trim() !== '' && !/^https?:\/\//i.test(f.demoUrl.trim())) return 'Demo link must start with https:// or http://.';
  return null;
}

export const emptyForm: FormState = {
  name: '', category: '', description: '', keywords: '', naicsCodes: '', pscCodes: '', pastPerformance: '', owner: '',
  priceMin: '', priceMax: '', priceUnit: '', typicalWeeks: '', demoUrl: '', deposit: '',
};
export const formFrom = (s: ServiceOffering): FormState => ({
  name: s.name ?? '', category: s.category ?? '', description: s.description ?? '',
  keywords: joinList(s.keywords), naicsCodes: joinList(s.naicsCodes), pscCodes: joinList(s.pscCodes),
  pastPerformance: s.pastPerformance ?? '', owner: s.owner ?? '',
  priceMin: numText(s.priceMin), priceMax: numText(s.priceMax), priceUnit: s.priceUnit ?? '',
  typicalWeeks: numText(s.typicalWeeks), demoUrl: s.demoUrl ?? '', deposit: numText(s.deposit),
});
const PRICING_KEYS = ['priceMin', 'priceMax', 'priceUnit', 'typicalWeeks', 'demoUrl', 'deposit'] as const;

/**
 * The form -> API body. When `initial` is given (an edit), a pricing field the person did not change is OMITTED, so
 * an edit opened from incomplete data (e.g. the catalog list failed to load) can never send null and wipe a stored
 * price. A field they cleared on purpose is sent as null.
 */
export const inputFrom = (f: FormState, initial?: FormState): ServiceOfferingInput => {
  const out: ServiceOfferingInput = {
    name: f.name.trim(), category: f.category.trim() || undefined, description: f.description.trim() || undefined,
    keywords: parseList(f.keywords), naicsCodes: parseList(f.naicsCodes), pscCodes: parseList(f.pscCodes),
    pastPerformance: f.pastPerformance.trim() || undefined, owner: f.owner.trim() || undefined,
    priceMin: toNum(f.priceMin), priceMax: toNum(f.priceMax), priceUnit: f.priceUnit || null,
    typicalWeeks: toNum(f.typicalWeeks), demoUrl: f.demoUrl.trim() || null, deposit: toNum(f.deposit),
  };
  if (initial) for (const k of PRICING_KEYS) if (f[k].trim() === initial[k].trim()) delete out[k];
  return out;
};

interface Props { initial: FormState; title: string; onCancel: () => void; onSave: (f: FormState) => void; saving: boolean }

export default function ServiceFormModal({ initial, title, onCancel, onSave, saving }: Props): React.ReactElement {
  const [f, setF] = useState<FormState>(initial);
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const pricingProblem = priceError(f);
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
          <form onSubmit={(e) => { e.preventDefault(); if (f.name.trim() && !pricingProblem) onSave(f); }}>
            <div className="modal-body">
              <div className="row g-3">
                <div className="col-md-8">
                  <label className="form-label" htmlFor="svc-name">Service name <span className="text-danger">*</span></label>
                  <input id="svc-name" className="form-control" value={f.name} onChange={set('name')} required maxLength={200} autoFocus />
                </div>
                <div className="col-md-4">
                  <label className="form-label" htmlFor="svc-category">Category</label>
                  <input id="svc-category" className="form-control" value={f.category} onChange={set('category')} maxLength={80} placeholder="IT / Consulting / Data / AI" />
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="svc-desc">Description</label>
                  <textarea id="svc-desc" className="form-control" rows={2} value={f.description} onChange={set('description')} maxLength={4000} />
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="svc-keywords">Keywords <span className="text-secondary small">(comma-separated, used for matching)</span></label>
                  <input id="svc-keywords" className="form-control" value={f.keywords} onChange={set('keywords')} placeholder="data analytics, dashboards, ETL, case management" />
                </div>
                <div className="col-md-6">
                  <label className="form-label" htmlFor="svc-naics">NAICS codes <span className="text-secondary small">(comma-separated)</span></label>
                  <input id="svc-naics" className="form-control" value={f.naicsCodes} onChange={set('naicsCodes')} placeholder="541512, 541511" />
                </div>
                <div className="col-md-6">
                  <label className="form-label" htmlFor="svc-psc">PSC codes <span className="text-secondary small">(optional)</span></label>
                  <input id="svc-psc" className="form-control" value={f.pscCodes} onChange={set('pscCodes')} placeholder="D302, R425" />
                </div>
                <div className="col-md-8">
                  <label className="form-label" htmlFor="svc-pastperf">Past performance <span className="text-secondary small">(references / notes)</span></label>
                  <textarea id="svc-pastperf" className="form-control" rows={2} value={f.pastPerformance} onChange={set('pastPerformance')} maxLength={4000} />
                </div>
                <div className="col-md-4">
                  <label className="form-label" htmlFor="svc-owner">Owner / POC</label>
                  <input id="svc-owner" className="form-control" value={f.owner} onChange={set('owner')} maxLength={120} placeholder="name or email" />
                </div>
                <div className="col-12">
                  <h6 className="mb-0 mt-1">Pricing and delivery <span className="text-secondary small fw-normal">(optional; used to draft marketplace proposals. Leave blank if not priced yet.)</span></h6>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="svc-price-min">Price from (USD)</label>
                  <input id="svc-price-min" className="form-control" type="number" min={0} step="0.01" inputMode="decimal" value={f.priceMin} onChange={set('priceMin')} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="svc-price-max">Price to (USD)</label>
                  <input id="svc-price-max" className="form-control" type="number" min={0} step="0.01" inputMode="decimal" value={f.priceMax} onChange={set('priceMax')} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="svc-price-unit">Priced per</label>
                  <select id="svc-price-unit" className="form-select" value={f.priceUnit} onChange={set('priceUnit')}>
                    <option value="">Not set</option>
                    <option value="project">Project</option>
                    <option value="month">Month</option>
                    <option value="hour">Hour</option>
                    <option value="person">Person</option>
                  </select>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="svc-deposit">Deposit, once</label>
                  <input id="svc-deposit" className="form-control" type="number" min={0} step="0.01" inputMode="decimal" value={f.deposit} onChange={set('deposit')} aria-describedby="svc-deposit-help" />
                  <div id="svc-deposit-help" className="form-text">Charged once at the start, on top of the price above. Leave empty if there is none.</div>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label" htmlFor="svc-weeks">Typical weeks</label>
                  <input id="svc-weeks" className="form-control" type="number" min={1} max={260} step={1} inputMode="numeric" value={f.typicalWeeks} onChange={set('typicalWeeks')} />
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="svc-demo">Demo link</label>
                  <input id="svc-demo" className="form-control" type="url" maxLength={500} value={f.demoUrl} onChange={set('demoUrl')} placeholder="https://" />
                </div>
                {pricingProblem && (
                  <div className="col-12"><div className="alert alert-warning py-1 px-2 small mb-0" role="alert" id="svc-pricing-error">{pricingProblem}</div></div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving || !f.name.trim() || !!pricingProblem}>
                {saving ? 'Saving…' : 'Save service'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
