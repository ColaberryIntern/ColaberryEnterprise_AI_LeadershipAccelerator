import React from 'react';
import type { PackLine, PartnerLine } from './cardPerformanceViewTypes';

/**
 * SP2.3: the "By pack" and "By partner" tables. Each reads left to right as the funnel: source, scans, demo tried,
 * contact shared, lead, customer, then revenue (packs) or commission owed (partners).
 */
const FUNNEL_HEAD = (
  <>
    <th className="n">Scans</th><th className="n">Tried the demo</th><th className="n">Shared details</th><th className="n">Leads</th><th className="n">Customers</th>
  </>
);

function FunnelCells({ l }: { l: Pick<PackLine, 'visits' | 'demos' | 'contacts' | 'leads' | 'customers'> }) {
  return (
    <>
      <td className="n">{l.visits}</td><td className="n">{l.demos}</td><td className="n">{l.contacts}</td><td className="n">{l.leads}</td><td className="n">{l.customers}</td>
    </>
  );
}

export function PackTable({ rows }: { rows: PackLine[] }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No Solution Pack is live or has activity in this window.</p>;
  return (
    <div className="cperf-scroll">
      <table className="cperf-f">
        <thead><tr><th>Pack</th><th className="n">Sources</th>{FUNNEL_HEAD}<th className="n">Revenue</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.key}><td>{p.industry}</td><td className="n">{p.sources}</td><FunnelCells l={p} /><td className="n">{p.revenue}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PartnerTable({ rows }: { rows: PartnerLine[] }) {
  if (!rows.length) return <p className="cperf-muted cperf-small">No referral partner has a pack link yet.</p>;
  return (
    <div className="cperf-scroll">
      <table className="cperf-f">
        <thead><tr><th>Partner</th><th>Pack</th>{FUNNEL_HEAD}<th className="n">Commission owed</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.key}><td>{p.name}</td><td>{p.pack}</td><FunnelCells l={p} /><td className="n">{p.commission}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
