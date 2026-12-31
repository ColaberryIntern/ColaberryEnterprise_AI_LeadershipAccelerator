import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';
import { ACCENT, HowHead } from './howV6Parts';

/**
 * "Three steps. No big-bang project." (kit src/pages/how-it-works.html, `#how`). Unlike Home's
 * version of this band, each step here carries a short checklist instead of a sketched artifact.
 * The middle step is marked by its "Where everyone starts" label, not by color alone. Aleem's
 * copy; it matches the live Home steps word for word.
 *
 * A step with no body text is left out rather than rendered as an empty card (visibleSteps).
 */

export interface HowStep {
  readonly title: string;
  readonly body: string;
  readonly points: readonly string[];
  /** The step everyone starts with: accent rail and node, and the label. */
  readonly start?: boolean;
}

export const HOW_STEPS: readonly HowStep[] = [
  {
    title: 'Find the ROI',
    body: 'We sit with your leaders and the people who do the work, map the business processes, and rank them by what automating each one would return.',
    points: ['Processes mapped with the people who run them', 'Ranked by return and feasibility', 'A shortlist, not a wish list'],
  },
  {
    title: 'Prove it with a demo pilot',
    body: 'We take the best process on the list and automate it with Claude Code: a working demo on your real workflow, so the return is something you can see rather than a slide.',
    points: ['One process, built and running', 'The ROI case beside it', 'A clear yes or no on going further'],
    start: true,
  },
  {
    title: 'Roll it out, leader by leader',
    body: 'Then we keep going. We work with each of your leaders in turn, moving their department to AI, one at a time or across the company at once.',
    points: ['Each leader gets their own shortlist', 'Each department proven, then scaled', 'One platform tracking all of it'],
  },
];

/** The steps that have something to say: a title and body text. */
export function visibleSteps(steps: readonly HowStep[]): readonly HowStep[] {
  return steps.filter((s) => s.title.trim() !== '' && s.body.trim() !== '');
}

const S = {
  lead: css('flex: 1 1 300px; max-width: 400px'),
  list: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: var(--space-16) var(--space-12)'),
  step: css('background: linear-gradient(var(--line-strong), var(--line-strong)) 0 27px / 100% 2px no-repeat; display: flex; flex-direction: column; gap: var(--space-3)'),
  stepOn: css('background: linear-gradient(var(--accent), var(--accent)) 0 27px / 100% 2px no-repeat; display: flex; flex-direction: column; gap: var(--space-3)'),
  nodeOn: css('background: var(--accent); border-color: var(--accent); color: var(--accent-contrast)'),
  h: css('margin: var(--space-3) 0 0'),
  badge: css('align-self: flex-start'),
  text: css('margin: 0; color: var(--fg-muted)'),
  points: css('margin-top: var(--space-2)'),
};

export default function HowStepsBand({ steps = HOW_STEPS }: { readonly steps?: readonly HowStep[] }): React.ReactElement {
  const shown = visibleSteps(steps);
  return (
    <section className="b-section b-section--alt lp-sec" id="how" aria-labelledby="w-t">
      <div className="b-section__inner">
        <HowHead
          eyebrow="The three steps"
          titleId="w-t"
          title={<>Three steps. <span style={ACCENT}>No big-bang project.</span></>}
          side={<p className="b-section__lead" style={S.lead}>Every engagement follows the same path: find where AI pays, prove it with something running, then take it to the next leader.</p>}
          gap={16}
          wide
        />
        <ol style={S.list}>
          {shown.map((s, i) => (
            <li style={s.start ? S.stepOn : S.step} key={s.title}>
              <span className="lp-node" style={s.start ? S.nodeOn : undefined}>{i + 1}</span>
              <h3 style={S.h}>{s.title}</h3>
              {s.start && <span className="b-badge" style={S.badge}>Where everyone starts</span>}
              <p style={S.text}>{s.body}</p>
              {s.points.length > 0 && (
                <ul className="lp-list" style={S.points}>
                  {s.points.map((p) => <li key={p}><Ic name="i-ok" />{p}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
