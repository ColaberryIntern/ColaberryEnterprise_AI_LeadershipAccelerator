import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';
import { FW_CLOSING_EYEBROW, FW_OPEN } from './freeWorkspaceCopy';
import { FW_LINKS } from './workspacePreviewData';

/**
 * His closing band on free-workspace.html (a dark island, not the shared #start band): the
 * headline, live's two buttons with live's destinations (/try, and /lab, which lands on the demo
 * pilot intake), and the three numbered steps. The numbers are step positions, not figures.
 */

const S = { island: css('background: var(--bg); color: var(--fg)') };

const STEPS: readonly (readonly [string, string])[] = [
  ['Open the workspace', 'It opens on sample data shaped to the real metrics, and says so on screen.'],
  ['Look at both views', 'The learner experience and the management view, in one account.'],
  ['Invite your team', 'The sample gives way to their actual progress. No credit card.'],
];

export default function FreeWorkspaceClosingBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-island" data-theme="dark" style={S.island}>
      <div className="b-section__inner">
        <div className="c-split c-closing--band">
          <div>
            <p className="b-eyebrow">{FW_CLOSING_EYEBROW}</p>
            <h2 className="b-section__title">Two minutes to see whether this is real.</h2>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={FW_LINKS.workspace}>{FW_OPEN}<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
              <ChromeLink className="b-btn b-btn--secondary" href={FW_LINKS.opportunity}>Map an opportunity instead</ChromeLink>
            </div>
          </div>
          <ol className="c-next">
            {STEPS.map(([title, body], i) => (
              <li key={title}><span className="lp-ledger__n" data-step="">{`0${i + 1}`}</span><span><strong>{title}</strong>{body}</span></li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
