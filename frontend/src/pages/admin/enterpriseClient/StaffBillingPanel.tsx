import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../utils/api';
import { SectionCard, StatusBadge } from '../../../components/admin/shell';
import { errorOf } from './clientTypes';
import { fmtMoney } from '../../../services/clientBillingApi';

/**
 * EP3.1 staff side of Contract and billing (M0 Q5: staff enter billing). A draft is internal; any other status is shown
 * to the client (the server derives visibility from status). Amounts are typed in dollars and sent as integer cents.
 * Adds are keyed: a double click adds one; a failed add keeps the form and its key; success resets both. A paid invoice
 * and a signed contract show their date, which staff can correct (it defaults to the day it was marked).
 */
interface Contract { id: string; title: string; term: string | null; status: string; signedOn: string | null }
interface Invoice { id: string; number: string; description: string; amountCents: number; status: string; dueOn: string | null; sentOn: string | null; paidOn: string | null }
interface Billing { contracts: Contract[]; invoices: Invoice[] }
const CONTRACT = [['draft', 'Draft (internal)'], ['sent', 'Sent'], ['signed', 'Signed']] as const;
const INVOICE = [['draft', 'Draft (internal)'], ['planned', 'Planned'], ['sent', 'Invoiced'], ['paid', 'Paid']] as const;
const newKey = () => `bl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Moving OFF paid (or signed) clears its date on the server and may hide the item from the client: one wrong pick
 * would erase a real payment date (EP3.1 verifier). Ask first; any other change goes straight through.
 */
/**
 * A date box with its word printed next to it. A paid invoice shows two dates (sent and paid); without visible words
 * staff could not tell them apart (seen on production during the EP4.1 live check).
 */
function DateField({ word, label, value, onPick }: { word: string; label: string; value: string | null; onPick: (d: string) => void }): React.ReactElement {
  return (
    <label className="d-flex align-items-center gap-1 small text-muted mb-0">
      {word}
      <input className="form-control form-control-sm" style={{ width: 150 }} type="date" aria-label={label} value={value ?? ''}
        onChange={(e) => { if (e.target.value) onPick(e.target.value); }} />
    </label>
  );
}

function leaving(current: string, guarded: string, next: string, what: string): boolean {
  if (current !== guarded || next === guarded) return true;
  return window.confirm(`This clears the ${what.trim()} and may hide it from the client. Continue?`);
}

/** "15,000" or "15000.50" -> 1500050 cents; null for anything that is not a non-negative amount with at most 2 decimals. */
export function dollarsToCents(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function AddInvoice({ base, after, fail }: { base: string; after: () => Promise<void>; fail: (e: unknown) => void }): React.ReactElement {
  const [f, setF] = useState({ number: '', description: '', amount: '', dueOn: '', status: 'draft' });
  const [key, setKey] = useState(newKey);
  const cents = dollarsToCents(f.amount);
  const add = async () => {
    try {
      await api.post(`${base}/invoices`, { number: f.number.trim(), description: f.description.trim(), amountCents: cents, dueOn: f.dueOn || null, status: f.status, clientKey: key });
      setF({ number: '', description: '', amount: '', dueOn: '', status: 'draft' }); setKey(newKey()); await after();
    } catch (e) { fail(e); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="d-flex flex-wrap gap-2 align-items-center mb-2" data-testid="staff-add-invoice">
      <input className="form-control form-control-sm" style={{ width: 110 }} aria-label="Invoice number" placeholder="INV-1" maxLength={40} value={f.number} onChange={set('number')} />
      <input className="form-control form-control-sm" style={{ width: 200 }} aria-label="Milestone" placeholder="Milestone" maxLength={200} value={f.description} onChange={set('description')} />
      <input className="form-control form-control-sm" style={{ width: 120 }} aria-label="Amount in dollars" placeholder="$15,000" value={f.amount} onChange={set('amount')} />
      <input className="form-control form-control-sm" style={{ width: 150 }} type="date" aria-label="Due date" value={f.dueOn} onChange={set('dueOn')} />
      <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label="New invoice status" value={f.status} onChange={set('status')}>{INVOICE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <button type="button" className="btn btn-primary btn-sm" disabled={!f.number.trim() || !f.description.trim() || cents === null} onClick={add}>Add invoice</button>
    </div>
  );
}

function AddContract({ base, after, fail }: { base: string; after: () => Promise<void>; fail: (e: unknown) => void }): React.ReactElement {
  const [title, setTitle] = useState('');
  const [term, setTerm] = useState('');
  const [key, setKey] = useState(newKey);
  const add = async () => {
    try { await api.post(`${base}/contracts`, { title: title.trim(), term: term.trim() || null, clientKey: key }); setTitle(''); setTerm(''); setKey(newKey()); await after(); } catch (e) { fail(e); }
  };
  return (
    <div className="d-flex flex-wrap gap-2 align-items-center mb-2" data-testid="staff-add-contract">
      <input className="form-control form-control-sm" style={{ width: 220 }} aria-label="Contract title" placeholder="Contract title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      <input className="form-control form-control-sm" style={{ width: 200 }} aria-label="Term" placeholder="Term, e.g. pilot, 12 weeks" maxLength={200} value={term} onChange={(e) => setTerm(e.target.value)} />
      <button type="button" className="btn btn-outline-primary btn-sm" disabled={!title.trim()} onClick={add}>Add contract (draft)</button>
    </div>
  );
}

export default function StaffBillingPanel({ clientId }: { clientId: string }): React.ReactElement {
  const base = `/api/admin/enterprise-clients/${clientId}/portal/billing`;
  const [b, setB] = useState<Billing | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const d = (await api.get(base)).data as Partial<Billing> | undefined;
      // An unexpected reply must not take the whole client page down: show it as this panel's error.
      if (!Array.isArray(d?.contracts) || !Array.isArray(d?.invoices)) { setError('Billing could not be loaded.'); return; }
      setError(''); setB(d as Billing);
    } catch (e) { setError(errorOf(e)); }
  }, [base]);
  useEffect(() => { load(); }, [load]);
  const fail = (e: unknown) => setError(errorOf(e));
  const patch = (url: string, body: unknown) => { setError(''); api.patch(url, body).then(load).catch(fail); };
  return (
    <SectionCard title="Contract and billing" icon="briefcase-line">
      {error ? <div className="alert alert-danger py-1 px-2 small" role="alert">{error}</div> : null}
      <h6 className="small fw-bold">Contract</h6>
      {b?.contracts.map((c) => (
        <div key={c.id} className="d-flex flex-wrap gap-2 align-items-center mb-1" data-testid="staff-contract">
          <span className="fw-semibold">{c.title}</span>{c.term ? <span className="small text-muted">{c.term}</span> : null}
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label={`Status of ${c.title}`} value={c.status}
            onChange={(e) => { if (leaving(c.status, 'signed', e.target.value, `signing date ${c.signedOn ?? ''}`)) patch(`${base}/contracts/${c.id}`, { status: e.target.value }); }}>
            {CONTRACT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {c.status === 'signed' ? (
            <DateField word="Signed" label={`Signed on, ${c.title}`} value={c.signedOn} onPick={(d) => patch(`${base}/contracts/${c.id}`, { signedOn: d })} />
          ) : null}
        </div>
      ))}
      <AddContract base={base} after={load} fail={fail} />
      <h6 className="small fw-bold mt-3">Invoices and milestones</h6>
      {b?.invoices.map((i) => (
        <div key={i.id} className="d-flex flex-wrap gap-2 align-items-center mb-1" data-testid="staff-invoice">
          <span className="small text-muted">{i.number}</span><span className="fw-semibold">{i.description}</span><span>{fmtMoney(i.amountCents)}</span>
          <select className="form-select form-select-sm" style={{ width: 'auto' }} aria-label={`Status of ${i.number}`} value={i.status}
            onChange={(e) => { if (leaving(i.status, 'paid', e.target.value, `payment date ${i.paidOn ?? ''}`)) patch(`${base}/invoices/${i.id}`, { status: e.target.value }); }}>
            {INVOICE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {i.status === 'sent' || i.status === 'paid' ? (
            <DateField word="Sent" label={`Sent on, ${i.number}`} value={i.sentOn} onPick={(d) => patch(`${base}/invoices/${i.id}`, { sentOn: d })} />
          ) : null}
          {i.status === 'paid' ? (
            <DateField word="Paid" label={`Paid on, ${i.number}`} value={i.paidOn} onPick={(d) => patch(`${base}/invoices/${i.id}`, { paidOn: d })} />
          ) : null}
          <StatusBadge label={i.status === 'draft' ? 'Internal' : 'Client sees it'} tone={i.status === 'draft' ? 'neutral' : 'success'} />
        </div>
      ))}
      <AddInvoice base={base} after={load} fail={fail} />
    </SectionCard>
  );
}
