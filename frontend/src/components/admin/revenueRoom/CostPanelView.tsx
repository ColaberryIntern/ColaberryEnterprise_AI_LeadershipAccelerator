import React from 'react';
import { fmtCount } from '../revenueFlow/fmtCount';

/**
 * R28: what Colaberry Training costs, drawn for whichever tier is looking.
 *
 * Ali, 2026-12-06: "make sure me and Ram are the only ones that can see". He and Ram drill down
 * to per-person pay and adjust the numbers; everyone else is refused outright.
 *
 * ONE SHAPE, AND THE COMPONENT STILL NEVER CHOOSES
 *
 * The server decides access before it reads the cost inputs, so this view only ever receives a
 * payload it is allowed to draw in full. It renders what it was given rather than deciding what
 * to withhold, which is why there is no "hide the salaries" branch anywhere in it. An earlier
 * version had a second totals-only shape for one viewer; that tier is gone, and what replaced
 * it is stronger, because a refused caller now gets no payload instead of a smaller one.
 *
 * WHAT A NUMBER'S COLOR MEANS
 *
 * Measured came out of a real record. Estimate is a market band for a role and is probably
 * wrong for the person. Unknown is a bill we can prove exists and cannot price. 79% of this
 * cost base is estimate, so a panel that drew all three alike would be read as far more solid
 * than it is.
 */

/**
 * One tier. Ali narrowed the cost panel to himself and Ram on 2026-12-06, so there is no
 * totals-only view any more and a refused caller gets a 403 rather than a smaller payload.
 * Kept as a named type rather than removed, because the server still states the access level
 * on every response and the client should keep rendering what it was actually given.
 */
export type CostAccess = 'full';
export type Confidence = 'measured' | 'estimate' | 'unknown';

export interface CostPerson {
  id: string;
  name: string;
  role: string;
  region: 'US' | 'India' | 'Other';
  amount: number;
  unit: 'yr' | 'mo' | 'hr';
  fullTime: boolean;
  active: boolean;
  confidence: Confidence;
  note?: string;
  monthlyCost: number;
}

export interface CostLine {
  key: string;
  label: string;
  monthly: number;
  sharePct: number;
  confidence: Confidence;
  evidence: string;
  charged: number;
}

export interface BreakEvenRow {
  label: string;
  revenueNeeded: number;
  gapFromHere: number;
  membershipsAt199: number;
}

export interface CostTotalsView {
  total: number;
  revenue: number;
  gap: number;
  payroll: number;
  commission: number;
  other: number;
  processingFees: number;
  headcount: number;
  payrollSharePct: number;
  byRegion?: Record<string, number>;
}

export interface CostPanelData {
  access: CostAccess;
  canEdit: boolean;
  totals: CostTotalsView;
  breakEven: BreakEvenRow[];
  people?: CostPerson[];
  lines?: CostLine[];
  revenue?: Array<{ key: string; label: string; monthly: number; note: string }>;
  categories?: Array<{ label: string; monthly: number }>;
  note?: string;
  lastEdited?: { by: string | null; at: string | null } | null;
}

const money = (n: number): string => {
  const v = Number.isFinite(n) ? n : 0;
  return `$${Math.round(v).toLocaleString('en-US')}`;
};

const TAG: Record<Confidence, { bg: string; fg: string; label: string }> = {
  measured: { bg: 'var(--status-success-bg)', fg: 'var(--status-success)', label: 'measured' },
  estimate: { bg: 'var(--status-warning-bg)', fg: 'var(--status-warning)', label: 'estimate' },
  unknown: { bg: 'var(--status-danger-bg)', fg: 'var(--status-danger)', label: 'unknown' },
};

export function ConfidenceTag({ value }: { value: Confidence }) {
  const t = TAG[value] ?? TAG.unknown;
  return (
    <span
      className="px-2 rounded-pill"
      style={{ background: t.bg, color: t.fg, fontSize: 10, fontWeight: 700, letterSpacing: '.4px' }}
      data-testid={`cost-conf-${value}`}
    >
      {t.label}
    </span>
  );
}

/** The headline. Both tiers get this, because a total names nobody. */
export function CostHeadline({ totals }: { totals: CostTotalsView }) {
  const short = totals.gap > 0;
  return (
    <div
      className="p-3 mb-3 rounded"
      data-testid="cost-headline"
      style={{
        background: short ? 'var(--status-danger-bg)' : 'var(--status-success-bg)',
        borderLeft: `3px solid ${short ? 'var(--status-danger)' : 'var(--status-success)'}`,
        color: 'var(--text-body)',
      }}
    >
      <div style={{ fontSize: 17, fontWeight: 700, color: short ? 'var(--status-danger)' : 'var(--status-success)' }}>
        Training costs {money(totals.total)} a month and takes in {money(totals.revenue)}.
      </div>
      <div className="small mt-1">
        {short
          ? <>That is a shortfall of <strong>{money(totals.gap)}</strong> a month.</>
          : <>That is <strong>{money(-totals.gap)}</strong> a month to the good.</>}
        {' '}Payroll is {fmtCount(totals.payrollSharePct)}% of the cost base.
      </div>
    </div>
  );
}

const CATEGORY_COLORS = ['var(--status-danger)', 'var(--status-warning)', 'var(--status-info)', 'var(--text-muted)'];

/** The four buckets, as a bar plus a legend: the shape of the cost above the detail. */
export function CostComposition({ categories }: { categories: Array<{ label: string; monthly: number }> }) {
  const total = categories.reduce((s, c) => s + (Number.isFinite(c.monthly) ? c.monthly : 0), 0) || 1;
  return (
    <div data-testid="cost-composition">
      <div className="d-flex rounded overflow-hidden" style={{ height: 22 }}>
        {categories.map((c, i) => (
          <span
            key={c.label}
            style={{ width: `${(c.monthly / total) * 100}%`, background: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}
            data-testid={`cost-cat-bar-${i}`}
          />
        ))}
      </div>
      <div className="small mt-2" style={{ color: 'var(--text-muted)' }}>
        {categories.map((c, i) => (
          <span key={c.label} className="me-3" data-testid={`cost-cat-${i}`}>
            <span style={{ color: CATEGORY_COLORS[i % CATEGORY_COLORS.length] }}>&#9632;</span>{' '}
            {c.label} {money(c.monthly)}
          </span>
        ))}
      </div>
    </div>
  );
}

export function BreakEvenTable({ rows }: { rows: BreakEvenRow[] }) {
  return (
    <div className="table-responsive">
      <table className="table table-sm mb-0" style={{ fontSize: 12 }} data-testid="cost-breakeven">
        <thead className="table-light">
          <tr>
            <th scope="col">Target</th>
            <th scope="col" className="text-end">Revenue needed</th>
            <th scope="col" className="text-end">Gap from here</th>
            <th scope="col" className="text-end">Memberships at $199</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} data-testid={`cost-be-${r.label.replace(/\s+/g, '-')}`}>
              <td>{r.label}</td>
              <td className="text-end">{money(r.revenueNeeded)}</td>
              <td className="text-end" style={{ color: r.gapFromHere > 0 ? 'var(--status-danger)' : 'var(--status-success)', fontWeight: 700 }}>
                {money(r.gapFromHere)}
              </td>
              <td className="text-end">{fmtCount(r.membershipsAt199)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default CostHeadline;
