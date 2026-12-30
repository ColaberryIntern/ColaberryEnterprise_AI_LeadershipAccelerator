import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { BUILD_LADDER, COMPARE_ROWS } from '../../../config/v2Pricing';
import { css, FG } from '../homeV6/homeV6Css';
import { HowHead } from '../howItWorksV6/howV6Parts';
import { ACCENT, Figures, LEAD, PRICING_LINKS } from './pricingV6Parts';

/**
 * "Inside Build: after the pilot" (kit src/pages/pricing.html, third section): the five steps,
 * each card taller than the last, and the two notes for watching cash or having a budget. The
 * steps, their prices and "Take this step when" lines are the live BUILD_LADDER (Ali,
 * 2026-12-13: only the Pilot carries a price, read from config; every other step says it is
 * priced from the business case). The emoji the V2 ladder carried are gone (his design has none).
 *
 * Then "Not sure which service fits?" (fourth section): the link to the comparison table on
 * /services. "10 points" is the live table's row count (COMPARE_ROWS), so it cannot go stale.
 */

const S = {
  list: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: var(--space-4); align-items: end'),
  k: css('text-transform: uppercase; color: var(--fg-muted)'),
  h: css('margin: 0'),
  priced: css('margin: 0; color: var(--success)'),
  unpriced: css('margin: 0; color: var(--fg-muted)'),
  when: css('margin: auto 0 0; padding-top: var(--space-4); color: var(--fg-muted)'),
  notes: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: var(--space-4); margin-top: var(--space-6)'),
  note: css('margin: 0; padding: var(--space-4) var(--space-6); border: 1px solid var(--line); border-radius: var(--radius); background: var(--bg-elevated)'),
  compare: css('padding-top: var(--space-12); padding-bottom: var(--space-12)'),
  compareInner: css('display: flex; flex-wrap: wrap; gap: var(--space-4) var(--space-8); justify-content: space-between; align-items: center'),
  compareText: css('flex: 1 1 320px'),
  compareH: css('margin: 0 0 4px'),
  compareP: css('margin: 0; color: var(--fg-muted)'),
};

/** His card: padding, a minimum height that grows 40 px a step, the first one outlined in the accent. */
function stepStyle(i: number): React.CSSProperties {
  return {
    ...css('padding: var(--space-6); box-sizing: border-box; display: flex; flex-direction: column; gap: var(--space-2)'),
    minHeight: `${190 + 40 * i}px`,
    ...(i === 0 ? { borderColor: 'var(--accent)' } : {}),
  };
}

export function PricingLadderBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Steps after the pilot">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Inside Build: after the pilot"
          title={<>Grow one step at a time, <span style={ACCENT}>or jump ahead.</span></>}
          side={<p className="b-section__lead" style={LEAD}>Everyone starts with a Pilot. From there, take the next step when the numbers say so, or go straight to the size of partnership you’re ready for.</p>}
          gap={12}
        />
        <ol style={S.list}>
          {BUILD_LADDER.map((s, i) => (
            <li className="b-card lp-lift" style={stepStyle(i)} key={s.key}>
              <span className="overline" style={S.k} data-figure-kind="step">Step {i + 1}</span>
              <h3 className="h4" style={S.h}>{s.name}</h3>
              <p className="label" style={i === 0 ? S.priced : S.unpriced}><Figures text={s.price} /></p>
              <p className="body-sm" style={S.when}><strong style={FG}>Take this step when</strong> {s.rightWhen}</p>
            </li>
          ))}
        </ol>
        <div style={S.notes}>
          <p style={S.note}><strong>Watching cash?</strong> Move up one step at a time, and let part of the value each step returns help pay for the next.</p>
          <p style={S.note}><strong>Have a budget?</strong> Skip ahead to System Build, Application Build or Department as soon as the Pilot shows we’re the right partner.</p>
        </div>
      </div>
    </section>
  );
}

export function PricingCompareBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Compare the services" style={S.compare}>
      <div className="b-section__inner" style={S.compareInner}>
        <div style={S.compareText}>
          <h2 className="h3" style={S.compareH}>Not sure which service fits?</h2>
          <p style={S.compareP}>See Build, Guide and Train side by side on <span data-figure-kind="count">{COMPARE_ROWS.length}</span> points, from who does the building to commercial terms.</p>
        </div>
        <ChromeLink className="b-btn b-btn--secondary" href={PRICING_LINKS.compare}>Compare the three services<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
      </div>
    </section>
  );
}
