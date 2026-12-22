import React from 'react';
import { Link } from 'react-router-dom';
import { SectionCard } from '../../../../components/admin/shell';
import type { CashToday, Load } from './todayApi';
import { usd } from './todayModel';

/**
 * RV2.4: cash collected by Central week, last 12 weeks. Memberships under Open House deposits above the line,
 * refunds hanging below it, all on ONE scale so a refund bar is never visually inflated. Colors come from tokens
 * via revenue.css classes. Every bar carries its exact figures in a <title> and in the screen-reader table.
 */
const W = 640; const H = 224; const LEFT = 52; const TOP = 12; const AXIS = 168; const BOTTOM = 196;

export default function CashWeeksChart({ state, paymentsHref }: { state: Load<CashToday>; paymentsHref: string }): React.ReactElement | null {
  if (state.status === 'off' || state.status === 'denied') return null;
  const actions = <Link to={paymentsHref}>All payments</Link>;
  if (state.status !== 'ready') {
    return (
      <SectionCard title="Cash collected, last 12 weeks" actions={actions}>
        <p className="rev-muted mb-0" data-testid="rev-chart-status">{state.status === 'loading' ? 'Loading' : 'Unavailable: the cash summary did not load.'}</p>
      </SectionCard>
    );
  }
  const weeks = state.data.weeks;
  const up = Math.max(1, ...weeks.map((w) => w.membershipsCents + w.depositsCents));
  const down = Math.max(0, ...weeks.map((w) => w.refundsCents));
  const max = Math.max(up, down);
  const scale = (AXIS - TOP) / max; // px per cent, shared above and below the line
  const slot = (W - LEFT - 8) / weeks.length;
  const bar = Math.max(8, slot * 0.6);
  const grid = [0, 0.5, 1].map((f) => ({ y: AXIS - (AXIS - TOP) * f, v: usd(Math.round(max * f)) }));
  const empty = weeks.every((w) => w.membershipsCents + w.depositsCents + w.refundsCents === 0);
  return (
    <SectionCard title="Cash collected, last 12 weeks" subtitle={`Weeks run Monday to Sunday, Central. Counts ${state.data.source}.`} actions={actions}>
      {empty && <p className="rev-muted" data-testid="rev-chart-empty">No cash was collected in these 12 weeks.</p>}
      <svg viewBox={`0 0 ${W} ${H}`} className="rev-chart" role="img" aria-label="Cash collected by week, last 12 weeks" data-testid="rev-chart">
        {grid.map((g) => (
          <g key={g.y}>
            <line x1={LEFT} x2={W - 8} y1={g.y} y2={g.y} className="rev-chart-grid" />
            <text x={LEFT - 6} y={g.y + 4} textAnchor="end" className="rev-chart-label">{g.v}</text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const x = LEFT + i * slot + (slot - bar) / 2;
          const hm = w.membershipsCents * scale; const hd = w.depositsCents * scale; const hr = Math.min(BOTTOM - AXIS - 8, w.refundsCents * scale);
          return (
            <g key={w.start} data-testid="rev-chart-week">
              <title>{`Week of ${w.label}: memberships ${usd(w.membershipsCents)}, deposits ${usd(w.depositsCents)}, refunds ${usd(w.refundsCents)}`}</title>
              {hm > 0 && <rect x={x} y={AXIS - hm} width={bar} height={hm} className="rev-bar-m" />}
              {hd > 0 && <rect x={x} y={AXIS - hm - hd} width={bar} height={hd} className="rev-bar-d" />}
              {hr > 0 && <rect x={x} y={AXIS} width={bar} height={hr} className="rev-bar-r" />}
              {(i % 3 === 0 || i === weeks.length - 1) && <text x={x + bar / 2} y={H - 6} textAnchor="middle" className="rev-chart-label">{w.label}</text>}
            </g>
          );
        })}
        <line x1={LEFT} x2={W - 8} y1={AXIS} y2={AXIS} className="rev-chart-axis" />
      </svg>
      <ul className="rev-legend">
        <li><span className="rev-sw rev-bar-m" />Memberships</li>
        <li><span className="rev-sw rev-bar-d" />Open House deposits</li>
        <li><span className="rev-sw rev-bar-r" />Refunds (below the line)</li>
      </ul>
      <table className="visually-hidden">
        <caption>Cash by week</caption>
        <thead><tr><th>Week of</th><th>Memberships</th><th>Deposits</th><th>Refunds</th></tr></thead>
        <tbody>{weeks.map((w) => <tr key={w.start}><td>{w.label}</td><td>{usd(w.membershipsCents)}</td><td>{usd(w.depositsCents)}</td><td>{usd(w.refundsCents)}</td></tr>)}</tbody>
      </table>
    </SectionCard>
  );
}
