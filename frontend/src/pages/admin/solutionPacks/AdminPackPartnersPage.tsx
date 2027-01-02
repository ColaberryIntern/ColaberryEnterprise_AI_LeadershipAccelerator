import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { listPartners, type PartnerListRow } from '../../../services/packPartnerApi';
import PartnerDetailView, { PARTNERS_PATH, partnerLoadError } from './PartnerDetailView';

/**
 * Solution Pack referral partners (SP2.2): /admin/card-performance/partners lists the alumni referral profiles with
 * their pack code count; /admin/card-performance/partners/:profileId gives one partner a code per pack, shows each
 * link and QR with its funnel, records a customer, and approves and marks paid each commission month. Nothing on
 * these pages moves money: "Mark paid" records that Ali paid it.
 */

function PartnerList() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<PartnerListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    listPartners(search).then(setRows).catch((err) => setError(partnerLoadError(err)));
  }, [search]);
  return (
    <div className="container-fluid py-3">
      <p className="mb-1"><Link to="/admin/card-performance/packs">Solution packs</Link></p>
      <h1 className="h4">Referral partners</h1>
      <p className="text-muted small">Partners are the alumni referral profiles. Give one a personal code per pack, then share its link or QR.</p>
      <form className="d-flex gap-2 mb-3" role="search" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); }}>
        <label htmlFor="partner-q" className="visually-hidden">Search partners by name or email</label>
        <input id="partner-q" className="form-control form-control-sm w-auto" value={q} maxLength={120}
          onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" />
        <button type="submit" className="btn btn-outline-primary btn-sm">Search</button>
      </form>
      {error && <div className="alert alert-danger">{error}</div>}
      {!rows && !error && <p className="text-muted">Loading...</p>}
      {rows && rows.length === 0 && <p className="text-muted">No referral partners match.</p>}
      {rows && rows.length > 0 && (
        <table className="table table-sm align-middle">
          <thead><tr><th>Partner</th><th>Email</th><th>Status</th><th className="text-end">Pack codes</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link to={`${PARTNERS_PATH}/${r.id}`}>{r.name}</Link></td>
                <td className="small">{r.email}</td>
                <td><span className={`badge ${r.status === 'active' ? 'bg-success' : 'bg-secondary'}`}>{r.status}</span></td>
                <td className="text-end">{r.codes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function AdminPackPartnersPage() {
  const { profileId } = useParams();
  return profileId ? <PartnerDetailView profileId={profileId} /> : <PartnerList />;
}
