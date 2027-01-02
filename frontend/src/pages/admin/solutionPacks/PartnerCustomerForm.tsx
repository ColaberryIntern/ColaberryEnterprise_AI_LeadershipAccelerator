import React, { useState } from 'react';
import { dollarsToCents, recordPartnerCustomer, type PartnerLink } from '../../../services/packPartnerApi';
import { errorText } from '../../../services/solutionPackApi';

/**
 * Record a customer a partner's code brought in (SP2.2). Saving again with more months billed adds only the missing
 * commission months (max 12); the same values again change nothing. A different monthly fee is refused by the server.
 */
interface Props { links: PartnerLink[]; onSaved: () => void }

export default function PartnerCustomerForm({ links, onSaved }: Props) {
  const [sourceId, setSourceId] = useState(links[0]?.source_id ?? '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [fee, setFee] = useState('');
  const [months, setMonths] = useState('1');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = dollarsToCents(fee);
    const m = Number(months);
    if (!sourceId || !name.trim() || !email.trim()) { setMsg({ ok: false, text: 'Pick the code and enter the customer and their email.' }); return; }
    if (cents === null) { setMsg({ ok: false, text: 'Enter the monthly fee in dollars, like 499 or 499.00.' }); return; }
    if (!Number.isInteger(m) || m < 1) { setMsg({ ok: false, text: 'Months billed is a whole number, 1 or more.' }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const r = await recordPartnerCustomer({ source_id: sourceId, customer_name: name.trim(), contact_email: email.trim(), monthly_fee_cents: cents, months_billed: m });
      setMsg({ ok: true, text: `${r.created ? 'Customer recorded' : 'Customer already recorded'}. ${r.added} month(s) added, ${r.months_recorded} on the ledger.` });
      onSaved();
    } catch (err) { setMsg({ ok: false, text: errorText(err, 'Could not save. Try again.') }); }
    finally { setBusy(false); }
  };

  if (links.length === 0) return <p className="text-muted small">Create a pack code first; a customer is recorded on a code.</p>;
  return (
    <form onSubmit={submit} className="row g-2 align-items-end" noValidate>
      <div className="col-md-3">
        <label htmlFor="cust-code" className="form-label small">Partner code</label>
        <select id="cust-code" className="form-select form-select-sm" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
          {links.map((l) => <option key={l.source_id} value={l.source_id}>{l.industry} ({l.code})</option>)}
        </select>
      </div>
      <div className="col-md-3">
        <label htmlFor="cust-name" className="form-label small">Customer business</label>
        <input id="cust-name" className="form-control form-control-sm" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="col-md-2">
        <label htmlFor="cust-email" className="form-label small">Customer email</label>
        <input id="cust-email" type="email" className="form-control form-control-sm" value={email} maxLength={255} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="col-md-2">
        <label htmlFor="cust-fee" className="form-label small">Monthly fee ($)</label>
        <input id="cust-fee" inputMode="decimal" className="form-control form-control-sm" value={fee} onChange={(e) => setFee(e.target.value)} />
      </div>
      <div className="col-md-1">
        <label htmlFor="cust-months" className="form-label small">Months billed</label>
        <input id="cust-months" type="number" min={1} max={120} className="form-control form-control-sm" value={months} onChange={(e) => setMonths(e.target.value)} />
      </div>
      <div className="col-md-1">
        <button type="submit" className="btn btn-primary btn-sm w-100" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
      </div>
      {msg && <div className={`col-12 small ${msg.ok ? 'text-success' : 'text-danger'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div>}
    </form>
  );
}
