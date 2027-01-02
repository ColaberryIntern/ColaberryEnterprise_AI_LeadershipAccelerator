import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PackLinkCard } from '../../../components/referrals/SolutionPackLinksPanel';
import { createPartnerCode, getPartner, money, moveCommission, type PartnerCommission, type PartnerDetail } from '../../../services/packPartnerApi';
import { errorText, listPacks, statusOf, type PackListRow } from '../../../services/solutionPackApi';
import PartnerCustomerForm from './PartnerCustomerForm';

/**
 * One referral partner (SP2.2): add a code per pack (idempotent: a pack that already has one is not offered), the
 * links and QR with their funnel, the customer form, and the commission months with Approve and Mark paid.
 */
export const PARTNERS_PATH = '/admin/card-performance/partners';

export function partnerLoadError(err: unknown): string {
  const s = statusOf(err);
  if (s === 401) return 'Sign in again.';
  if (s === 403) return 'Your account does not have access to Synapse Connect.';
  if (s === 404) return 'Not found.';
  return 'Could not load. Try again.';
}

const STATUS_BADGE: Record<string, string> = { pending: 'bg-warning text-dark', approved: 'bg-info text-dark', paid: 'bg-success' };

function CommissionRow({ c, onMoved }: { c: PartnerCommission; onMoved: (msg: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: 'approve' | 'paid') => {
    setBusy(true);
    try { await moveCommission(c.id, action); onMoved(null); } catch (err) { onMoved(errorText(err, 'Could not save. Try again.')); }
    finally { setBusy(false); }
  };
  return (
    <tr>
      <td>{c.customer_name}<br /><span className="small text-muted">{c.pack_slug}</span></td>
      <td>Month {c.month}</td>
      <td className="text-end">{money(c.amount_cents)}</td>
      <td><span className={`badge ${STATUS_BADGE[c.payment_status] ?? 'bg-secondary'}`}>{c.payment_status}</span></td>
      <td className="text-end">
        {c.payment_status === 'pending' && <button type="button" className="btn btn-outline-primary btn-sm" disabled={busy} onClick={() => act('approve')}>Approve</button>}
        {c.payment_status === 'approved' && <button type="button" className="btn btn-outline-success btn-sm" disabled={busy} onClick={() => act('paid')}>Mark paid</button>}
        {c.payment_status === 'paid' && <span className="small text-muted">Paid {c.paid_at ? new Date(c.paid_at).toLocaleDateString('en-US') : ''}</span>}
      </td>
    </tr>
  );
}

export default function PartnerDetailView({ profileId }: { profileId: string }) {
  const [data, setData] = useState<PartnerDetail | null>(null);
  const [packs, setPacks] = useState<PackListRow[]>([]);
  const [pick, setPick] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await getPartner(profileId)); } catch (err) { setError(partnerLoadError(err)); }
  }, [profileId]);
  useEffect(() => { void load(); listPacks().then(setPacks).catch(() => setPacks([])); }, [load]);

  const open = packs.filter((p) => !data?.links.some((l) => l.pack_slug === p.slug));
  const addCode = async () => {
    const slug = pick || open[0]?.slug;
    if (!slug) return;
    setBusy(true);
    setMsg(null);
    try { await createPartnerCode(profileId, slug); setPick(''); await load(); } catch (err) { setMsg(errorText(err, 'Could not create the code. Try again.')); }
    finally { setBusy(false); }
  };
  const afterMove = (m: string | null) => { setMsg(m); void load(); };

  if (error) return <div className="container-fluid py-3"><div className="alert alert-danger">{error}</div><Link to={PARTNERS_PATH}>All partners</Link></div>;
  if (!data) return <div className="container-fluid py-3"><p className="text-muted">Loading...</p></div>;
  const t = data.totals;
  return (
    <div className="container-fluid py-3">
      <p className="mb-1"><Link to={PARTNERS_PATH}>All partners</Link></p>
      <h1 className="h4 mb-1">{data.partner.name}</h1>
      <p className="small text-muted">{data.partner.email} · Owed {money(t.owed_cents)} (pending {money(t.pending_cents)}, approved {money(t.approved_cents)}) · Paid {money(t.paid_cents)}</p>
      {msg && <div className="alert alert-warning py-2" role="alert">{msg}</div>}

      <h2 className="h6 mt-3">Pack codes</h2>
      {open.length > 0 && (
        <div className="d-flex gap-2 align-items-center mb-3">
          <label htmlFor="add-pack" className="visually-hidden">Pack for the new code</label>
          <select id="add-pack" className="form-select form-select-sm w-auto" value={pick || open[0].slug} onChange={(e) => setPick(e.target.value)}>
            {open.map((p) => <option key={p.slug} value={p.slug}>{p.industry} ({p.status})</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" onClick={addCode} disabled={busy}>{busy ? 'Creating...' : 'Create code'}</button>
        </div>
      )}
      {data.links.length === 0 && <p className="text-muted small">No pack codes yet.</p>}
      <div className="row g-3 mb-4">
        {data.links.map((l) => <div key={l.source_id} className="col-12 col-xl-6"><PackLinkCard link={l} /></div>)}
      </div>

      <h2 className="h6">Record a customer</h2>
      <div className="mb-4"><PartnerCustomerForm key={data.links.length} links={data.links} onSaved={() => void load()} /></div>

      <h2 className="h6">Commission months</h2>
      <p className="small text-muted">10% of the monthly fee for each of the first 12 months. Approve a month, then mark it paid once you have paid it.</p>
      {data.commissions.length === 0
        ? <p className="text-muted small">Nothing recorded yet.</p>
        : (
          <table className="table table-sm align-middle">
            <thead><tr><th>Customer</th><th>Month</th><th className="text-end">Amount</th><th>Status</th><th /></tr></thead>
            <tbody>{data.commissions.map((c) => <CommissionRow key={c.id} c={c} onMoved={afterMove} />)}</tbody>
          </table>
        )}
    </div>
  );
}
