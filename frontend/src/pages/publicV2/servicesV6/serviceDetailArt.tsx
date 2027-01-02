import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';

/**
 * The picture under "What it is" on each service page (kit src/content/services-*.json,
 * `what.visual`, drawn by tools/components.py). The live data (v2ServicePages.ts) has no
 * equivalent for these, so they are his structure and copy, kept as he labels them: Build's
 * screen and Guide's workflow both carry an "illustrative" badge and no figures; Train's is a
 * description of the assigned FDE's role, which the live page already states in prose.
 */

/** Build: a sketch of a custom operations hub (his `type: "mock"`). */
function BuildMock(): React.ReactElement {
  return (
    <div className="c-mock">
      <p className="c-mock__bar"><span>Your Company · Operations Hub</span><span className="b-badge b-badge--neutral">Custom-built · illustrative</span></p>
      <div className="c-mock__body">
        <ul className="c-mock__nav">
          {['Exceptions queue', 'Vendors', 'Approvals', 'Reports', 'Settings'].map((n) => <li key={n}>{n}</li>)}
        </ul>
        <div className="c-mock__main">
          <p className="c-mock__h">Today’s exceptions, triaged by AI</p>
          <div className="c-lanes">
            {[['Auto-resolved', 'Routed'], ['Needs review', 'Your team'], ['Escalated', 'Manager']].map(([k, v]) => (
              <div key={k}><strong>{k}</strong><small>{v}</small></div>
            ))}
          </div>
          <ul className="c-rows">
            <li><span>Order mismatch: vendor code format</span><span className="b-badge b-badge--success"><Ic name="i-ok" cls="b-icon b-icon--sm" />Resolved</span></li>
            <li><span>Missing PO on high-value invoice</span><span className="b-badge b-badge--warning"><Ic name="i-clock" cls="b-icon b-icon--sm" />Review</span></li>
            <li><span>Duplicate shipment request</span><span className="b-badge b-badge--neutral"><Ic name="i-alert" cls="b-icon b-icon--sm" />Escalated</span></li>
          </ul>
        </div>
      </div>
    </div>
  );
}

const GUIDE_STEPS: readonly (readonly [string, string])[] = [
  ['Trigger', 'Invoice arrives by email'],
  ['AI step', 'Read, match to PO in your ERP'],
  ['Rule', 'Over threshold? Ask a person in Teams'],
  ['Done', 'Posted in your ERP, logged'],
];
const MONTHS = ['M 1', 'M 2', 'M 3', 'M 4', 'M 5', 'M 6'];
const PHASES: readonly (readonly [string, number])[] = [
  ['Training + first guided build', 2],
  ['Guided building, department by department', 4],
];

/** Guide: one workflow across the systems a company already has, over the six months (his `type: "workflow"`). */
function GuideArt(): React.ReactElement {
  return (
    <div className="lp-art">
      <p className="lp-art__head"><span>Your systems</span><span className="b-badge b-badge--neutral">Illustrative</span></p>
      <p className="c-chips">
        {['Your ERP', 'Your CRM', 'Email', 'Shared drive', 'Slack / Teams'].map((c) => <span className="b-chip" key={c}>{c}</span>)}
      </p>
      <ol className="c-flow">
        {GUIDE_STEPS.map(([k, v]) => <li key={k}><span className="c-label">{k}</span>{v}</li>)}
      </ol>
      <p className="lp-art__foot">Illustrative. No new tool to log into: the workflow connects the systems you already have.</p>
      <div className="c-months" aria-hidden="true">{MONTHS.map((m) => <span key={m}>{m}</span>)}</div>
      <div className="c-months c-months--phase">
        {PHASES.map(([t, n]) => <span key={t} style={css(`grid-column: span ${n}`)}>{t}</span>)}
      </div>
    </div>
  );
}

/** Train: the assigned FDE (his `type: "byline"`). */
function TrainByline(): React.ReactElement {
  return (
    <div className="c-panel c-panel--accent">
      <p className="c-byline">
        <span className="b-avatar b-avatar--lg" aria-hidden="true">FDE</span>
        <span><strong>Your assigned Forward Deployed Engineer</strong>Enrolls your people, tracks their progress, and connects what they learn to your processes.</span>
      </p>
    </div>
  );
}

export default function ServiceDetailArt({ slug }: { readonly slug: string }): React.ReactElement | null {
  if (slug === 'build') return <BuildMock />;
  if (slug === 'guide') return <GuideArt />;
  if (slug === 'train') return <TrainByline />;
  return null;
}
