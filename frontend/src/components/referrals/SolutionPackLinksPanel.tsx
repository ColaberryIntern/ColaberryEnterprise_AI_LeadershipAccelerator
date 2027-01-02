import React, { useEffect, useState } from 'react';
import { getMyPackLinks, money, type PartnerDetail, type PartnerLink } from '../../services/packPartnerApi';

/**
 * SP2.2: "Solution Pack links" on the referral dashboard. The partner's own link and QR per pack, with what each has
 * done: scans (visits), demos tried, leads, customers and commission owed. The commission is 10% of the customer's
 * monthly fee for their first 12 months, paid after Colaberry approves it. Hidden for a partner with no pack codes,
 * and quiet on a failed load (the rest of the dashboard still works).
 */
interface CardProps { link: PartnerLink }

export function PackLinkCard({ link }: CardProps) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(link.url); setCopied(true); } catch { setCopied(false); }
  };
  const stats: Array<[string, string]> = [
    ['Scans', String(link.visits)], ['Demos tried', String(link.demos_tried)], ['Leads', String(link.leads)],
    ['Customers', String(link.customers)], ['Commission owed', money(link.commission_owed_cents)],
  ];
  return (
    <div className="card h-100">
      <div className="card-body">
        <div className="d-flex gap-3 align-items-start">
          <img src={link.qr_svg_data_uri} alt={`QR code for your ${link.industry} link`} width={112} height={112} className="border rounded flex-shrink-0" />
          <div className="flex-grow-1 min-w-0">
            <h3 className="h6 mb-1 text-capitalize">{link.industry}</h3>
            {link.pack_status !== 'live' && <span className="badge bg-secondary mb-1">Not live yet</span>}
            <p className="small text-break mb-2"><a href={link.url} target="_blank" rel="noreferrer">{link.url}</a></p>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline-primary btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
              <a className="btn btn-outline-secondary btn-sm" href={link.qr_png_data_uri} download={`qr-${link.pack_slug}.png`}>Download QR</a>
            </div>
            <span className="visually-hidden" role="status">{copied ? 'Link copied' : ''}</span>
          </div>
        </div>
        <dl className="row row-cols-3 row-cols-md-5 g-2 mt-3 mb-0 small text-center">
          {stats.map(([label, value]) => (
            <div key={label} className="col"><dt className="fw-normal text-muted">{label}</dt><dd className="fw-semibold mb-0">{value}</dd></div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export default function SolutionPackLinksPanel() {
  const [data, setData] = useState<PartnerDetail | null>(null);
  useEffect(() => {
    let live = true;
    getMyPackLinks().then((d) => { if (live) setData(d); }).catch(() => { /* quiet: the panel stays hidden */ });
    return () => { live = false; };
  }, []);
  if (!data || data.links.length === 0) return null;
  return (
    <section className="mb-4" aria-labelledby="pack-links-heading">
      <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mb-2">
        <h2 id="pack-links-heading" className="h5 mb-0">Solution Pack links</h2>
        <span className="small text-muted">Owed {money(data.totals.owed_cents)} · Paid {money(data.totals.paid_cents)}</span>
      </div>
      <p className="small text-muted">
        Share your link or QR with businesses in each industry. You earn 10% of a customer's monthly fee for their first
        12 months, paid after Colaberry approves each month.
      </p>
      <div className="row g-3">
        {data.links.map((l) => <div key={l.source_id} className="col-12 col-lg-6"><PackLinkCard link={l} /></div>)}
      </div>
    </section>
  );
}
