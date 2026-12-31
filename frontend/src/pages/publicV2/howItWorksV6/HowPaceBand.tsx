import React from 'react';
import { css } from '../homeV6/homeV6Css';
import { ACCENT, HowHead } from './howV6Parts';

/**
 * "Your pace" (kit src/pages/how-it-works.html, third section): the two rollout shapes. Each
 * card draws four department tracks; the bars are shapes, not schedules (the track ends at
 * "Later", no length is claimed), so the drawing is aria-hidden and the caption under it says
 * the same thing in words. Aleem's copy; the live page's, less its two emoji.
 */

interface Path {
  readonly tag: string;
  readonly title: string;
  readonly body: string;
  /** Where each department's track starts, as a left offset in percent (Finance first). */
  readonly starts: readonly [string, string, string, string];
  readonly caption: string;
}

export const PATHS: readonly Path[] = [
  {
    tag: 'Path A',
    title: 'Department by department',
    body: 'Start where the ROI is clearest. Prove it, then take the result to the next leader. Each win funds the case for the next, and if you choose, part of its value too.',
    starts: ['14%', '32%', '50%', '68%'],
    caption: 'Departments begin one after another, each starting once the one before it is proven.',
  },
  {
    tag: 'Path B',
    title: 'Company-wide',
    body: 'One demo pilot to prove the approach, then every leader starts together, each with their own shortlist and their own processes. Usually funded from a budget.',
    starts: ['14%', '14%', '14%', '14%'],
    caption: 'Departments begin together, after a single demo pilot has proven the approach.',
  },
];

const DEPARTMENTS = ['Finance', 'Operations', 'Support', 'Sales'] as const;

const S = {
  lead: css('flex: 1 1 300px; max-width: 420px'),
  grid: css('display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: var(--space-6)'),
  card: css('background: var(--bg); box-shadow: none; padding: var(--space-8); display: flex; flex-direction: column; gap: var(--space-3)'),
  badge: css('align-self: flex-start'),
  h: css('margin: var(--space-2) 0 0; font-size: 31px; letter-spacing: -0.015em'),
  body: css('margin: 0; color: var(--fg-muted); flex: 1'),
  viz: css('display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-4)'),
  lane: css('display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: var(--space-3); align-items: center; font-size: 13px; font-weight: 600'),
  track: css('position: relative; height: 12px; border-radius: var(--radius-pill); background: var(--line)'),
  pilot: css('position: absolute; left: 0; top: 0; bottom: 0; width: 11%; border-radius: var(--radius-pill); background: var(--accent)'),
  axis: css('display: flex; justify-content: space-between; padding-left: 104px; font-size: 12px; color: var(--fg-muted)'),
  caption: css('margin: var(--space-3) 0 0; padding-top: var(--space-3); border-top: 1px solid var(--line); color: var(--fg-muted)'),
};

function bar(left: string): React.CSSProperties {
  return css(`position: absolute; left: ${left}; right: 0; top: 0; bottom: 0; border-radius: var(--radius-pill); background: var(--chart-seq-4)`);
}

function PathCard({ p }: { readonly p: Path }): React.ReactElement {
  return (
    <article className="b-card lp-lift" style={S.card}>
      <span className="b-badge" style={S.badge}>{p.tag}</span>
      <h3 style={S.h}>{p.title}</h3>
      <p style={S.body}>{p.body}</p>
      <div aria-hidden="true" style={S.viz}>
        {DEPARTMENTS.map((d, i) => (
          <div style={S.lane} key={d}>
            <span>{d}</span>
            <span style={S.track}>
              {i === 0 && <span style={S.pilot} />}
              <span style={bar(p.starts[i])} />
            </span>
          </div>
        ))}
        <div style={S.axis}><span>Demo pilot</span><span>Later</span></div>
      </div>
      <p className="caption" style={S.caption}>{p.caption}</p>
    </article>
  );
}

export default function HowPaceBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Your pace">
      <div className="b-section__inner">
        <HowHead
          eyebrow="Your pace"
          title={<>Department by department, <span style={ACCENT}>or company-wide.</span></>}
          side={<p className="b-section__lead" style={S.lead}>Same method either way. The difference is how many leaders we work with at once.</p>}
          gap={12}
        />
        <div style={S.grid}>
          {PATHS.map((p) => <PathCard p={p} key={p.tag} />)}
        </div>
      </div>
    </section>
  );
}
