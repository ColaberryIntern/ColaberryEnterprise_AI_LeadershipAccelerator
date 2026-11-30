import React, { useEffect, useState } from 'react';
import { card, h2, muted } from '../../portal/company/companyUi';
import { getBilling, fmtMoney, type ClientBilling, type ClientInvoiceView } from '../../../services/clientBillingApi';
import { fmtDay } from './clientPortalFormat';

/**
 * EP3.1 Contract and billing: what is signed, what is invoiced, what is paid. One source of truth for both sides: a
 * figure was once carried as "paid" in an internal thread when nothing had been signed or invoiced. Read only here;
 * staff enter billing.
 */
const grid: React.CSSProperties = { display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' };
const kpi: React.CSSProperties = { fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: 'var(--fs-h3)', color: 'var(--text-strong)', margin: 'var(--space-1) 0' };
const cell: React.CSSProperties = { padding: 'var(--space-2) var(--space-3)', borderBottom: 'var(--border-1) solid var(--border-subtle)', textAlign: 'left', verticalAlign: 'top' };
const pill = (tone: 'ok' | 'info' | 'warn' | 'grey'): React.CSSProperties => ({
  fontSize: 'var(--fs-caption, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 'var(--radius-pill)', whiteSpace: 'nowrap',
  background: { ok: 'var(--green-50, #E9F6EE)', info: 'var(--blue-50, #EAF2F6)', warn: 'var(--amber-50, #FFF6DF)', grey: 'var(--gray-100, #EEF1F4)' }[tone],
  color: { ok: 'var(--green-700, #2F8F4E)', info: 'var(--blue-700, #2B6A86)', warn: 'var(--amber-700, #8A5A00)', grey: 'var(--text-muted)' }[tone],
});

function statusPill(i: ClientInvoiceView): React.ReactElement {
  if (i.status === 'paid') return <span style={pill('ok')}>Paid{i.paidOn ? ` ${fmtDay(i.paidOn)}` : ''}</span>;
  if (i.status === 'sent') return <span style={pill(i.overdue ? 'warn' : 'info')}>{i.overdue ? 'Overdue' : 'Invoiced'}</span>;
  return <span style={pill('grey')}>Not invoiced</span>;
}

export default function BillingScreen(): React.ReactElement {
  const [data, setData] = useState<ClientBilling | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { getBilling().then(setData).catch(() => setFailed(true)); }, []);
  if (failed) return <p role="alert" style={muted} data-testid="billing-error">We could not load billing just now. Please refresh in a minute.</p>;
  if (!data) return <p style={muted} aria-busy="true">Loading...</p>;
  const { contract, invoices, totals } = data;
  const billed = invoices.filter((i) => i.status !== 'planned').length;
  return (
    <div data-testid="client-billing" style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <p style={muted}>What is signed, what is invoiced, what is paid. One source of truth for both sides.</p>
      <div style={grid}>
        <section style={card} data-testid="billing-contract"><div style={muted}>Contract</div>
          <div style={kpi}>{contract ? (contract.status === 'signed' ? 'Signed' : 'Not signed yet') : 'Not shared yet'}</div>
          <div style={muted}>{contract ? [contract.signedOn ? fmtDay(contract.signedOn) : null, contract.term].filter(Boolean).join(' · ') || contract.title : 'Your contract will appear here.'}</div>
        </section>
        <section style={card} data-testid="billing-invoiced"><div style={muted}>Invoiced to date</div><div style={kpi}>{fmtMoney(totals.invoicedCents)}</div>
          <div style={muted}>{invoices.length ? `${billed} of ${invoices.length} milestones` : 'Nothing invoiced yet'}</div></section>
        <section style={card} data-testid="billing-paid"><div style={muted}>Paid</div><div style={kpi}>{fmtMoney(totals.paidCents)}</div>
          <div style={muted}>{totals.overdueCount ? `${totals.overdueCount} overdue` : totals.outstandingCents ? `${fmtMoney(totals.outstandingCents)} outstanding` : 'Nothing overdue'}</div></section>
      </div>
      <section style={card}>
        <h2 style={{ ...h2, marginBottom: 'var(--space-4)' }}>Invoices and milestones</h2>
        {invoices.length === 0 ? <p style={muted} data-testid="billing-empty">No invoices yet.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 'var(--fs-body-sm)' }}>
              <thead><tr><th style={cell}>Milestone</th><th style={cell}>Amount</th><th style={cell}>Due</th><th style={cell}>Status</th></tr></thead>
              <tbody>{invoices.map((i) => (
                <tr key={i.number} data-testid="invoice">
                  <td style={cell}>{i.description}<div style={muted}>{i.number}</div></td>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>{fmtMoney(i.amountCents)}</td>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>{i.dueOn ? fmtDay(i.dueOn) : 'To be set'}</td>
                  <td style={cell}>{statusPill(i)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
