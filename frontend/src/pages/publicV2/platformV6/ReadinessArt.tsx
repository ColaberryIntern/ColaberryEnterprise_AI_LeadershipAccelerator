import React, { useState } from 'react';
import { canShow } from '../../../components/publicV2/Claim';
import { LEVELS } from '../../../components/publicV2/ReceiptsDrilldown';
import { css } from '../homeV6/homeV6Css';
import { ArtCard } from './platformArt';
import { PLATFORM_ROUTE } from './platformV6Data';

/**
 * For your people: the readiness card (kit platform.json `readiness`), and his boundary note.
 *
 * HIS PICTURE, THE LIVE DRILL-DOWN. He draws the three levels (organization, person, what is
 * behind it) as a path, with the organization's figures under it. The V2 page let a visitor open
 * each level; this keeps that: the three path steps are tabs, the organization is selected on
 * load, so the page at rest is his picture, and a click (or the arrow keys) shows the person or
 * the gate. The words and figures of every level are the live data (ReceiptsDrilldown.tsx
 * LEVELS); the organization level is word for word his.
 *
 * GOVERNED. The card depicts the organization readiness roll-up (`surface.readiness.rollup`,
 * requiresSampleLabel); if that claim may not show on /platform, the card is left out.
 *
 * THE BOUNDARY NOTE is his wording. Its thresholds are the real Engineer gate, not sample data
 * (seeders.ts rank 5; the "of N" figures of the gate level), which is why it sits outside the
 * Sample card. PlatformV2.test.tsx holds its numbers to LEVELS.
 */

export const READINESS_CLAIM = 'surface.readiness.rollup';

const S = {
  step: css('cursor: pointer'),
  on: css('cursor: pointer; border-color: var(--accent)'),
  panel: css('display: flex; flex-direction: column; gap: var(--space-3)'),
};

function onKey(e: React.KeyboardEvent<HTMLElement>, at: number, go: (i: number) => void): void {
  const last = LEVELS.length - 1;
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: last }[e.key];
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(at); return; }
  if (to === undefined) return;
  e.preventDefault();
  const next = to < 0 ? last : to > last ? 0 : to;
  go(next);
  const tab = document.getElementById(`pl-rd-tab-${next}`);
  if (tab) tab.focus();
}

export function ReadinessCard(): React.ReactElement {
  const [at, setAt] = useState(0);
  const level = LEVELS[at];
  return (
    <ArtCard title={LEVELS[0].who}>
      <ol className="c-path" role="tablist" aria-label="Drill-down level">
        {LEVELS.map((l, i) => (
          <li
            key={l.k}
            id={`pl-rd-tab-${i}`}
            role="tab"
            aria-selected={i === at}
            aria-controls="pl-rd-panel"
            tabIndex={i === at ? 0 : -1}
            style={i === at ? S.on : S.step}
            onClick={() => setAt(i)}
            onKeyDown={(e) => onKey(e, i, setAt)}
          >
            <span className="c-label">{l.k}</span><strong>{l.who}</strong><span>{l.v}</span>
          </li>
        ))}
      </ol>
      <div id="pl-rd-panel" role="tabpanel" aria-labelledby={`pl-rd-tab-${at}`} style={S.panel}>
        <p className="c-muted">{level.sub}</p>
        <div className="c-stats">
          {level.rows.map((r) => (
            <div className="b-stat" key={r.l}>
              <p className="b-stat__label">{r.l}</p>
              <p className="b-stat__value">{r.r}</p>
              {r.note ? <p className="b-stat__meta">{r.note}</p> : null}
            </div>
          ))}
        </div>
        <p className="lp-art__foot">{level.foot}</p>
      </div>
    </ArtCard>
  );
}

export default function ReadinessArt(): React.ReactElement {
  return (
    <>
      {canShow(READINESS_CLAIM, PLATFORM_ROUTE) ? <ReadinessCard /> : null}
      <p className="c-fine" data-real-figures="">Where this stops. The manager view reaches the evidence behind a person (counts by source, the promotion gaps, the evaluations) and stops there. It does not open the commit itself. Managers see that the repository verified the work; reading the code is the reviewer’s job, in the repository, where it belongs. The Engineer thresholds above are the real ones: 22 evidence records, 7 reviewed artifacts, 10 GitHub items, 3 evaluations, 5 attendance, and an approval step beyond all of them.</p>
    </>
  );
}
