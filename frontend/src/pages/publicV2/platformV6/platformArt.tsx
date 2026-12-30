import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { COMMITS, ROLLOUT, SCHEDULE, STATUS_BADGE } from './platformV6Data';

/**
 * The sketched product pictures on Aleem's Platform page (kit tools/components.py `art()`): a
 * card with a head (title and a badge), the picture, and a foot line. His markup and classes.
 *
 * THE SAMPLE LABEL. Every card that holds a figure shows his "Sample data" badge in its head
 * (`sample` defaults on). PlatformV2.test.tsx fails on a figure outside a card with a visible
 * Sample label.
 */

export const SAMPLE_LABEL = 'Sample data';

export function SampleTag(): React.ReactElement {
  return <span className="b-badge b-badge--neutral" data-sample-label="">{SAMPLE_LABEL}</span>;
}

/** His `art()` card. `tag` replaces the Sample badge's slot in the head (the repository card). */
export function ArtCard({ title, tag, foot, children }: {
  readonly title: string;
  readonly tag?: React.ReactNode;
  readonly foot?: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="lp-art" data-sample-scope="">
      <p className="lp-art__head"><span>{title}</span>{tag ?? <SampleTag />}</p>
      {children}
      {foot ? <p className="lp-art__foot">{foot}</p> : null}
    </div>
  );
}

/** The hero picture: the Command Center overview, five releases with the current one marked. */
export function CommandCenterArt(): React.ReactElement {
  const state = (i: number): string => (i < 2 ? 'is-done' : i === 2 ? 'is-pilot' : '');
  return (
    <ArtCard title="Command Center · Overview" foot="Five releases, with the current one marked.">
      <ol className="lp-art__depts">
        {[1, 2, 3, 4, 5].map((r, i) => (
          <li className={state(i)} key={r}>
            {i < 2 ? <Ic name="i-ok" cls="b-icon b-icon--sm" /> : null}
            {i === 2 ? <Ic name="i-flask" cls="b-icon b-icon--sm" /> : null}
            Release {r}
          </li>
        ))}
      </ol>
      <ul className="lp-art__checks">
        {['Project summary', 'Next story', 'Operating status'].map((c) => (
          <li key={c}><Ic name="i-ok" cls="b-icon b-icon--sm" />{c}</li>
        ))}
      </ul>
    </ArtCard>
  );
}

/** For leaders: the rollout table. */
export function RolloutArt(): React.ReactElement {
  const title = 'Company · AI rollout';
  return (
    <ArtCard title={title} foot="Each row links to its ROI case, its owner and the commits behind it.">
      <div className="b-table-wrap" tabIndex={0} role="region" aria-label={title}>
        <table className="b-table c-table">
          <caption className="b-sr">An illustrative rollout: four processes across three departments, each at a different stage.</caption>
          <thead><tr><th scope="col">Department</th><th scope="col">Process</th><th scope="col">Progress</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {ROLLOUT.map(([dept, lead, proc, pct, word, st]) => (
              <tr key={proc}>
                <th scope="row">{dept}<small>{lead}</small></th>
                <td>{proc}</td>
                <td><div className="b-progress__track" role="img" aria-label={`${pct} percent`}><div className="b-progress__fill" style={{ width: `${pct}%` }} /></div></td>
                <td><span className={STATUS_BADGE[st][0]}><Ic name={STATUS_BADGE[st][1]} cls="b-icon b-icon--sm" />{word}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ArtCard>
  );
}

/** For project tracking: the build schedule. */
export function ScheduleArt(): React.ReactElement {
  return (
    <ArtCard title="Build schedule" foot="Releases, stories, and the day it is due.">
      <div className="c-gantt" role="img" aria-label="A build schedule on sample data: releases with stories plotted against dates, with markers for today, the end of the build and demo day.">
        {SCHEDULE.map(([label, s, w]) => (
          <div style={{ '--s': s, '--w': w } as React.CSSProperties} key={label}><span>{label}</span><i /></div>
        ))}
      </div>
    </ArtCard>
  );
}

/**
 * For proof: the connected repository. His head carries the "Connected" badge where the others
 * carry "Sample data". His content marks this card `sample: true` too and the V2 page labeled it
 * in its caption, so the label is kept, at the end of the foot line: an addition to his picture
 * (WS2.3). In the head it would push "Connected" onto a second line on a phone and move the rest
 * of the page down; the foot line has room on its last line at every width down to 390 px.
 */
export function CommitsArt(): React.ReactElement {
  const tag = <span className="b-badge b-badge--success"><Ic name="i-ok" cls="b-icon b-icon--sm" />Connected</span>;
  const foot = <>A story counts only when every criterion is confirmed. <strong data-sample-label="">{SAMPLE_LABEL}</strong></>;
  return (
    <ArtCard title="your-org/order-exceptions" tag={tag} foot={foot}>
      <ul className="c-commits">
        {COMMITS.map(([sha, msg, ac, ok]) => (
          <li key={sha}>
            <code>{sha}</code><span>{msg}</span><span className="c-muted">{ac}</span>
            <span className={ok ? 'b-badge b-badge--success' : 'b-badge b-badge--neutral'}><Ic name={ok ? 'i-ok' : 'i-clock'} cls="b-icon b-icon--sm" />{ok ? 'Confirmed' : 'Pending'}</span>
          </li>
        ))}
      </ul>
    </ArtCard>
  );
}
