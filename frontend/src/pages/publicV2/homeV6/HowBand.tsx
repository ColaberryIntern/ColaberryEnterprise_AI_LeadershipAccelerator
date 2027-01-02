import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css, cssVars } from './homeV6Css';
import { HOME_LINKS } from './homeV6Links';

/**
 * "Three steps. No big-bang project." (kit src/pages/index.html, `#how`): find the ROI, prove it
 * with a demo pilot, roll it out. Each step carries a small artifact; the two that show figures
 * (the shortlist bars and the rollout list) are labeled "Sample", and the bars are lengths, not
 * numbers. The middle step is marked by its "Where everyone starts" label, not by color alone.
 */

const S = {
  head: css('display: flex; flex-wrap: wrap; gap: var(--space-6) var(--space-16); justify-content: space-between; align-items: flex-end; margin-bottom: var(--space-16)'),
  headText: css('flex: 999 1 520px; min-width: 0'),
  title: css('margin: 0'),
  accent: css('color: var(--accent)'),
  lead: css('flex: 1 1 300px; max-width: 400px'),
  list: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: var(--space-16) var(--space-12)'),
  step: css('background: linear-gradient(var(--line-strong), var(--line-strong)) 0 27px / 100% 2px no-repeat; display: flex; flex-direction: column; gap: var(--space-3)'),
  stepOn: css('background: linear-gradient(var(--accent), var(--accent)) 0 27px / 100% 2px no-repeat; display: flex; flex-direction: column; gap: var(--space-3)'),
  nodeOn: css('background: var(--accent); border-color: var(--accent); color: var(--accent-contrast)'),
  stepH: css('margin: var(--space-3) 0 0'),
  start: css('align-self: flex-start'),
  text: css('margin: 0; color: var(--fg-muted)'),
  more: css('margin: var(--space-12) 0 0'),
  moreBtn: css('white-space: normal; text-align: left'),
};

const RANK: readonly [string, string][] = [['Invoice matching', '92'], ['Month-end close prep', '64'], ['Expense review', '38']];

function Sample(): React.ReactElement {
  return <span className="b-badge">Sample</span>;
}

export default function HowBand(): React.ReactElement {
  return (
    <section className="b-section b-section--alt lp-sec" id="how" aria-labelledby="w-t">
      <div className="b-section__inner">
        <div style={S.head}>
          <div style={S.headText}>
            <p className="b-eyebrow">How it works</p>
            <h2 className="b-section__title" id="w-t" style={S.title}>Three steps. <span style={S.accent}>No big-bang project.</span></h2>
          </div>
          <p className="b-section__lead" style={S.lead}>Every engagement follows the same path: find where AI pays, prove it with something running, then take it to the next leader.</p>
        </div>
        <ol style={S.list}>
          <li style={S.step}>
            <span className="lp-node">1</span>
            <h3 style={S.stepH}>Find the ROI</h3>
            <p style={S.text}>We sit with your leaders and the people who do the work, map the business processes, and rank them by what automating each one would return.</p>
            <div className="lp-art">
              <p className="lp-art__head"><span>Finance shortlist</span><Sample /></p>
              <ol className="lp-art__rank">
                {RANK.map(([what, w]) => <li key={what}><span>{what}</span><span className="lp-art__bar" style={cssVars({ '--w': w })} /></li>)}
              </ol>
              <p className="lp-art__foot">Ranked by return and feasibility. A shortlist, not a wish list.</p>
            </div>
          </li>
          <li style={S.stepOn}>
            <span className="lp-node" style={S.nodeOn}>2</span>
            <h3 style={S.stepH}>Prove it with a demo pilot</h3>
            <span className="b-badge" style={S.start}>Where everyone starts</span>
            <p style={S.text}>We take the best process on the list and automate it with Claude Code: a working demo on your real workflow, so the return is something you can see rather than a slide.</p>
            <div className="lp-art lp-art--on">
              <p className="lp-art__head"><span>Invoice matching</span><span className="b-badge"><Ic name="i-flask" cls="b-icon b-icon--sm" />Demo pilot</span></p>
              <ul className="lp-art__checks">
                <li><Ic name="i-ok" cls="b-icon b-icon--sm" />One process, built and running</li>
                <li><Ic name="i-ok" cls="b-icon b-icon--sm" />The ROI case beside it</li>
              </ul>
              <p className="lp-art__foot lp-art__ask">A clear yes or no on going further<span className="lp-art__yn" aria-hidden="true"><i>Yes</i><i>No</i></span></p>
            </div>
          </li>
          <li style={S.step}>
            <span className="lp-node">3</span>
            <h3 style={S.stepH}>Roll it out, leader by leader</h3>
            <p style={S.text}>Then we keep going. We work with each of your leaders in turn, moving their department to AI, one at a time or across the company at once.</p>
            <div className="lp-art">
              <p className="lp-art__head"><span>Rollout</span><Sample /></p>
              <ol className="lp-art__depts">
                <li className="is-done"><Ic name="i-ok" cls="b-icon b-icon--sm" />Finance</li>
                <li className="is-pilot"><Ic name="i-flask" cls="b-icon b-icon--sm" />Operations</li>
                <li className="is-next"><Ic name="i-clock" cls="b-icon b-icon--sm" />Customer service</li>
                <li>Sales</li>
                <li>HR</li>
                <li>IT &amp; Data</li>
              </ol>
              <p className="lp-art__foot">Each leader gets their own shortlist. Each department proven, then scaled. One platform tracking all of it.</p>
            </div>
          </li>
        </ol>
        <p style={S.more}><ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.howItWorks} style={S.moreBtn}>See how a rollout runs, department by department<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink></p>
      </div>
    </section>
  );
}
