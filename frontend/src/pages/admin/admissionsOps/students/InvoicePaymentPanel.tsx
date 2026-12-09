import React, { useState } from 'react';
import { SectionCard } from '../../../../components/admin/shell';
import { postInvoicePayment, type InvoicePaymentResult, type InvoicePlan } from '../../../../services/admissionsOpsInvoicePaymentApi';
import { centralTime } from '../today/todayFormat';

/**
 * Apply a PaySimple invoice payment to this student. For sales taken by invoice from the PaySimple dashboard, which
 * the app never sees. Two steps on purpose: Check (reads PaySimple, changes nothing) and then Apply. The payment is
 * named by its ID from the receipt; the server checks it is collected, not already on someone else, and exactly the
 * plan price less this student's credits. Anything else is refused with the reason, and nothing changes.
 */
const usd = (cents: number | null) => (cents === null ? '' : `$${(cents / 100).toFixed(2)}`);

export function invoiceSummary(r: InvoicePaymentResult): string | null {
  if (!r.payment || r.price_cents === null) return null;
  const credit = r.credit_cents ? ` less ${usd(r.credit_cents)} credit` : '';
  const when = r.payment.paid_at ? `, paid ${centralTime(r.payment.paid_at)}` : '';
  return `PaySimple payment ${r.payment.id}: ${usd(r.payment.amount_cents)} (${r.payment.status}${when}). Plan: ${usd(r.price_cents)}${credit}.`;
}

export default function InvoicePaymentPanel({ studentRef, onApplied }: { studentRef: string; onApplied: () => void }): React.ReactElement {
  const [paymentId, setPaymentId] = useState('');
  const [plan, setPlan] = useState<InvoicePlan>('annual');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InvoicePaymentResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const valid = /^[1-9][0-9]{0,14}$/.test(paymentId.trim());

  const run = (confirm: boolean) => {
    setBusy(true); setError(null);
    postInvoicePayment(studentRef, { payment_id: paymentId.trim(), plan, confirm })
      .then((r) => { setResult(r); if (r.outcome === 'applied') onApplied(); })
      .catch((err) => setError(err?.response?.data?.error ?? 'That did not finish. Nothing was changed.'))
      .finally(() => setBusy(false));
  };
  const reset = () => { setResult(null); setError(null); };
  const ready = result?.outcome === 'preview';
  const done = result?.outcome === 'applied' || result?.outcome === 'already_applied';
  const tone = done ? 'success' : ready ? 'info' : 'warning';

  return (
    <SectionCard title="Apply an invoice payment" subtitle="For a sale paid by a PaySimple invoice." icon="bank-card-line">
      <div data-testid="invoice-payment-panel">
        <div className="d-flex flex-wrap gap-2 align-items-end mb-2">
          <div>
            <label htmlFor="invoice-payment-id" className="form-label small mb-1">PaySimple payment ID</label>
            <input id="invoice-payment-id" className="form-control form-control-sm" inputMode="numeric" autoComplete="off" value={paymentId}
              onChange={(e) => { setPaymentId(e.target.value); reset(); }} placeholder="e.g. 159172611" disabled={busy || done} />
          </div>
          <div>
            <label htmlFor="invoice-plan" className="form-label small mb-1">Plan</label>
            <select id="invoice-plan" className="form-select form-select-sm" value={plan} onChange={(e) => { setPlan(e.target.value as InvoicePlan); reset(); }} disabled={busy || done}>
              <option value="annual">Annual</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
          {!ready && !done && <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => run(false)} disabled={!valid || busy} data-testid="invoice-check">Check</button>}
          {ready && <button type="button" className="btn btn-sm btn-primary" onClick={() => run(true)} disabled={busy} data-testid="invoice-apply">Apply</button>}
          {ready && <button type="button" className="btn btn-sm btn-link" onClick={reset} disabled={busy}>Cancel</button>}
        </div>
        {!paymentId && <p className="ops-muted small mb-0">The payment ID is on the PaySimple receipt and in the PaySimple dashboard.</p>}
        {busy && <p className="ops-muted small mb-0" role="status">Checking PaySimple.</p>}
        {error && <p className="alert alert-warning small py-1 px-2 mb-0" role="alert" data-testid="invoice-error">{error}</p>}
        {result && !busy && (
          <div className={`alert alert-${tone} small py-1 px-2 mb-0`} role="status" data-testid="invoice-result" data-outcome={result.outcome}>
            {invoiceSummary(result) && <span className="d-block">{invoiceSummary(result)}</span>}
            <strong>{result.message}</strong>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
