import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, ICON_BOX } from '../homeV6/homeV6Css';
import { ACCENT, HowHead } from './howV6Parts';

/**
 * "How we count value" (kit src/pages/how-it-works.html, sixth section): hard savings, added
 * profit and hours freed up, kept apart. The words are the live page's (Ali, 2026-12-13), less
 * the emoji, and match Aleem's. Whether a kind counts toward the next build is said in the badge
 * text, not by its color alone.
 */

interface ValueKind {
  readonly icon: string;
  readonly title: string;
  readonly body: string;
  readonly example: string;
  /** True when it counts toward the next build as soon as it is measured. */
  readonly counts: boolean;
}

export const VALUE_KINDS: readonly ValueKind[] = [
  {
    icon: 'i-bank',
    title: 'Hard savings',
    body: 'Money you stop spending: overtime, vendor fees, software you no longer need.',
    example: 'For example: fewer overtime hours to close the month.',
    counts: true,
  },
  {
    icon: 'i-trend',
    title: 'Added profit',
    body: 'New sales, after what it costs to deliver them.',
    example: 'For example: quotes that go out the same day and win more jobs.',
    counts: true,
  },
  {
    icon: 'i-clock',
    title: 'Hours freed up',
    body: 'Time your people get back. It counts once it turns into money.',
    example: 'For example: those hours now go to calls that bring in revenue.',
    counts: false,
  },
];

const S = {
  lead: css('flex: 1 1 300px; max-width: 420px'),
  grid: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: var(--space-6)'),
  card: css('background: var(--bg); box-shadow: none; padding: var(--space-8); display: flex; flex-direction: column; gap: var(--space-3)'),
  h: css('margin: var(--space-2) 0 0'),
  body: css('margin: 0'),
  example: css('margin: 0; color: var(--fg-muted); flex: 1'),
  badge: css('align-self: flex-start'),
};

export default function HowValueBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Value">
      <div className="b-section__inner">
        <HowHead
          eyebrow="How we count value"
          title={<>Three kinds of value. <span style={ACCENT}>We keep them apart.</span></>}
          side={<p className="b-section__lead" style={S.lead}>Saving your team 100 hours is not the same as having the money in the bank. We show which is which, so you always know what AI is really returning.</p>}
          gap={12}
        />
        <div style={S.grid}>
          {VALUE_KINDS.map((v) => (
            <article className="b-card lp-lift" style={S.card} key={v.title}>
              <span className="b-feature__icon" style={ICON_BOX}><Ic name={v.icon} /></span>
              <h3 style={S.h}>{v.title}</h3>
              <p style={S.body}>{v.body}</p>
              <p className="body-sm" style={S.example}>{v.example}</p>
              {v.counts
                ? <span className="b-badge b-badge--success" style={S.badge}><Ic name="i-ok" />Counts toward the next build</span>
                : <span className="b-badge b-badge--warning" style={S.badge}><Ic name="i-clock" />Counts once it turns into money</span>}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
