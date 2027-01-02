import React from 'react';
import { css } from '../homeV6/homeV6Css';
import { JOURNEY } from '../../../config/v2Journey';
import type { JourneyStage } from '../../../config/v2Journey';
import { ACCENT, HowHead, NumberedSteps } from './howV6Parts';
import type { NumberedStep } from './howV6Parts';

/**
 * "How engagements grow" (kit src/pages/how-it-works.html, fifth section): one process to the
 * whole company in four moves, then the five stages inside one engagement.
 *
 * THE FIVE STAGES ARE THE LIVE DATA (JOURNEY, config/v2Journey.ts), not a copy of his text, and
 * each keeps its delivery label: the C2.2 capability audit found two of the five have no platform
 * capability behind them, so the page says which stages the platform does and which our team
 * does, in text (never color alone). Aleem's page carries the same five, word for word.
 */

export const GROWTH: readonly NumberedStep[] = [
  { title: 'Demo pilot', body: 'One process, shown as the finished product, from a short AI interview.' },
  { title: 'First department', body: 'The pilot’s leader gets the rest of their shortlist.' },
  { title: 'Next leaders', body: 'We work with each leader in turn, or all at once.' },
  { title: 'Company-wide', body: 'AI is how the work gets done, and your people can extend it.' },
];

const S = {
  sub: css('margin: var(--space-16) 0 var(--space-6); max-width: 760px'),
  stages: css('list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: calc(var(--radius) + 4px); background: var(--bg-elevated); overflow: hidden'),
  stage: css('display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-8); padding: var(--space-6)'),
  stageNext: css('display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-8); padding: var(--space-6); border-top: 1px solid var(--line)'),
  label: css('flex: 0 0 220px; display: flex; gap: var(--space-4); align-items: baseline'),
  n: css('font: 700 31px/1 var(--font-heading); color: var(--accent)'),
  name: css('margin: 0 0 6px'),
  summary: css('flex: 2 1 300px; margin: 0; color: var(--fg-muted)'),
  out: css('flex: 1 1 240px; margin: 0'),
  note: css('margin: var(--space-6) 0 0; color: var(--fg-muted); max-width: 760px'),
};

/** A tree that widens column by column. Decorative. */
function GrowArt(): React.ReactElement {
  const dots: readonly (readonly [number, number, string])[] = [
    [30, 70, '1'], [90, 52, '0.72'], [90, 88, '0.72'],
    [150, 34, '0.52'], [150, 70, '0.52'], [150, 106, '0.52'],
    [210, 22, '0.36'], [210, 54, '0.36'], [210, 86, '0.36'], [210, 118, '0.36'],
    [270, 22, '0.22'], [270, 54, '0.22'], [270, 86, '0.22'], [270, 118, '0.22'],
  ];
  return (
    <svg className="lp-ill lp-ill--head" viewBox="0 0 320 140" aria-hidden="true" focusable="false">
      <path className="i-l" d="M38 70 L82 52 M38 70 L82 88" />
      {dots.map(([cx, cy, o]) => <circle className="i-a" opacity={o} cx={cx} cy={cy} r="9" key={`${cx}-${cy}`} />)}
    </svg>
  );
}

function Stage({ s, i }: { readonly s: JourneyStage; readonly i: number }): React.ReactElement {
  const platform = s.delivery === 'platform';
  return (
    <li style={i === 0 ? S.stage : S.stageNext}>
      <div style={S.label}>
        <span className="b-tabular" style={S.n}>{String(i + 1).padStart(2, '0')}</span>
        <div>
          <h4 style={S.name}>{s.name}</h4>
          <span className={platform ? 'b-badge b-badge--neutral' : 'b-badge'}>{platform ? 'The platform does this' : 'Our team does this'}</span>
        </div>
      </div>
      <p style={S.summary}>{s.summary}</p>
      <p className="body-sm" style={S.out}><strong>You get:</strong> {s.output}</p>
    </li>
  );
}

export default function HowGrowBand({ className }: { readonly className: string }): React.ReactElement {
  const people = JOURNEY.filter((s) => s.delivery === 'people').length;
  return (
    <section className={className} aria-label="How engagements grow">
      <div className="b-section__inner">
        <HowHead
          eyebrow="How engagements grow"
          title={<>From one process <span style={ACCENT}>to the whole company.</span></>}
          side={<GrowArt />}
          gap={16}
        />
        <NumberedSteps steps={GROWTH} />
        <h3 style={S.sub}>Inside one engagement: five stages, from a problem you name to software your people built.</h3>
        <ol style={S.stages}>
          {JOURNEY.map((s, i) => <Stage s={s} i={i} key={s.key} />)}
        </ol>
        {people === 2 && (
          <p className="body-sm" style={S.note}>Two of the five are delivered by people rather than by software, and they say so. We would rather tell you that now than have you find it in week ten.</p>
        )}
      </div>
    </section>
  );
}
