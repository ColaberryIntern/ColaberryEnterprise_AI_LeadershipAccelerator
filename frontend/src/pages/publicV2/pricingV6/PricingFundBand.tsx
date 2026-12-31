import React from 'react';
import { css } from '../homeV6/homeV6Css';
import { MONTHS as YEAR, simulate } from '../fundingModel';
import { HowHead } from '../howItWorksV6/howV6Parts';
import { ACCENT, LEAD } from './pricingV6Parts';

/**
 * "Watch one workflow pay for the next." (kit src/pages/pricing.html, fifth section): his
 * illustration of the self-funding model (Ali, 2026-12-13), a stacked bar per month for twelve
 * months and the five moments beside it. Every number in it is an illustrative unit and the
 * caption says so ("Illustration only, not a forecast."); none is a price, a length or a result.
 * The card is marked `data-figure-kind="illustration"` and PricingV2.test.tsx holds it to that
 * caption and to holding no currency or duration.
 *
 * The bars are the live funding model (fundingModel.ts simulate('self'), the same run the V2
 * funding picture drew), at his scale of 7 px a unit; his dist/ bars are exactly that run. Each
 * moment is a month the run marks (its events), worded as he words it, plus his month-12 summary.
 */

const RUN = simulate('self');
/** Each month's value by workflow, zero values dropped (his stacks hold only the running ones). */
export const FUND_MONTHS: readonly (readonly number[])[] = RUN.months.map((m) => m.v.filter((x) => x > 0));
const LAST_TOTAL = RUN.months[YEAR - 1].v.reduce((a, b) => a + b, 0);

export const MOMENTS: readonly (readonly [string, string])[] = [
  ['M1', 'Pilot starts on Workflow 1.'],
  ['M3', 'Workflow 1 is returning value. Part of it goes into the next-build fund.'],
  ['M6', 'The fund covers the next build. Workflow 2 starts next month.'],
  ['M8', 'The fund covers the next build. Workflow 3 starts next month.'],
  ['M12', 'Workflows 2 and 3 were both paid for from value. The fund keeps filling for whatever is next.'],
];

const S = {
  card: css('display: flex; flex-wrap: wrap; gap: var(--space-8) var(--space-12); padding: var(--space-8)'),
  figure: css('flex: 2 1 420px; min-width: 0; margin: 0'),
  legend: css('display: flex; flex-wrap: wrap; gap: var(--space-4); margin: 0 0 var(--space-6); font-size: 13px; font-weight: 600'),
  key: css('display: inline-flex; align-items: center; gap: 6px'),
  chart: css('display: flex; align-items: flex-end; gap: 6px; height: 250px; border-bottom: 1px solid var(--chart-axis)'),
  col: css('flex: 1; display: flex; flex-direction: column; align-items: center; gap: 6px'),
  stack: css('width: 100%; max-width: 24px; display: flex; flex-direction: column-reverse; gap: 2px'),
  month: css('font-size: 12px; color: var(--fg-muted)'),
  caption: css('margin-top: var(--space-4); color: var(--fg-muted)'),
  moments: css('flex: 1 1 280px; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-4)'),
  moment: css('display: flex; gap: var(--space-3); align-items: flex-start; font-size: 15px; line-height: 1.45'),
};

const swatch = (n: number): React.CSSProperties => ({ width: '12px', height: '12px', borderRadius: '3px', background: `var(--chart-${n})` });
const bar = (units: number, n: number): React.CSSProperties => ({ height: `${units * 7}px`, borderRadius: '3px', background: `var(--chart-${n})` });

export default function PricingFundBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Illustration">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Optional · how one win can fund the next"
          title={<>Watch one workflow <span style={ACCENT}>pay for the next.</span></>}
          side={<p className="b-section__lead" style={LEAD}>An illustration of growing one step at a time: each workflow sets aside part of its value for the next build.</p>}
          gap={12}
        />
        <div className="b-card" style={S.card} data-figure-kind="illustration">
          <figure style={S.figure}>
            <p style={S.legend}>
              {[1, 2, 3].map((n) => <span style={S.key} key={n}><span style={swatch(n)} />Workflow {n}</span>)}
            </p>
            <div role="img" aria-label={`Value returned each month, stacked by workflow, rising from 0 in month 1 to ${LAST_TOTAL} units in month ${YEAR}`} style={S.chart}>
              {FUND_MONTHS.map((stack, m) => (
                <div style={S.col} key={m}>
                  <div style={S.stack}>{stack.map((u, w) => <span style={bar(u, w + 1)} key={w} />)}</div>
                  <span className="b-tabular" aria-hidden="true" style={S.month}>{m + 1}</span>
                </div>
              ))}
            </div>
            <figcaption className="caption" style={S.caption}>Value returned per month, months 1 to 12, in illustrative units. Illustration only, not a forecast.</figcaption>
          </figure>
          <ol style={S.moments}>
            {MOMENTS.map(([m, text]) => (
              <li style={S.moment} key={m}><span className="b-badge b-badge--neutral b-tabular">{m}</span><span>{text}</span></li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
