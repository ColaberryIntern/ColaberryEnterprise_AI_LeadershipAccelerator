import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import { SAMPLE_LABEL } from '../platformV6/platformArt';
import { FEED, ROSTER, TRAJECTORY, TRAJECTORY_STATS } from './workspacePreviewData';

/**
 * The workspace preview, folded in from Aleem's try.html (kit dist/try.html, second and third
 * sections): the Engineer Readiness trajectory panel, then the team's accomplishments beside
 * where the team sits. His markup and classes.
 *
 * SAMPLE DATA, LABELED. Every figure and name here is the workspace's sample team. Each block is a
 * `[data-sample-scope]` with a visible "Sample data" badge (the Platform page's): in
 * the trajectory panel's label line, and after each list's title. His try.html carried the label
 * once, in its hero; folded into this page each block says so itself. TryV2.test.tsx fails on
 * any figure outside a labeled block.
 */

/**
 * The Platform page's "Sample data" badge, set inline after a heading or a label. Its negative
 * block margin keeps it inside the line it sits on, so the label adds no height to his layout
 * where it fits on the line (it still wraps to its own line on a narrow phone).
 */
const TIGHT: React.CSSProperties = { marginBlock: '-4px', verticalAlign: 'middle', textTransform: 'none', letterSpacing: 'normal' };
function InlineSampleTag(): React.ReactElement {
  return <span className="b-badge b-badge--neutral" data-sample-label="" style={TIGHT}>{SAMPLE_LABEL}</span>;
}

const LINE = 'M8 118 C 90 112, 150 96, 210 72 S 320 30, 352 24';

export function WorkspaceTrajectoryBand({ className }: { readonly className: string }): React.ReactElement {
  const t = TRAJECTORY;
  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-panel c-trajpanel" data-sample-scope="">
          <div className="c-trajpanel__top">
            <div>
              <p className="c-label">{t.eyebrow} <InlineSampleTag /></p>
              <h2 className="c-h2">{t.title}</h2>
              <p className="c-big">{t.value} <span>{t.delta}</span></p>
              <p><span className="b-badge b-badge--success"><Ic name="i-trend" cls="b-icon b-icon--sm" />{t.flag}</span></p>
              <p className="c-muted">{t.text}</p>
            </div>
            <figure className="c-traj">
              <svg viewBox="0 0 360 150" role="img" aria-label={t.chartLabel}>
                <path className="c-traj__area" d={`${LINE} L352 142 L8 142 Z`} />
                <path className="c-traj__line" pathLength={1000} d={LINE} />
                <circle className="c-traj__dot" cx="8" cy="118" r="4" />
                <circle className="c-traj__dot c-traj__dot--now" cx="352" cy="24" r="6" />
              </svg>
              <figcaption><span>{t.from[0]}<small>{t.from[1]}</small></span><span>{t.to[0]}<small>{t.to[1]}</small></span></figcaption>
            </figure>
          </div>
          <div className="c-stats">
            {TRAJECTORY_STATS.map((s) => (
              <div className="b-stat" key={s.label}><p className="b-stat__label">{s.label}</p><p className="b-stat__value">{s.value}</p><p className="b-stat__meta">{s.meta}</p></div>
            ))}
          </div>
          <p className="c-fine">{t.fine}</p>
        </div>
      </div>
    </section>
  );
}

function FeedList(): React.ReactElement {
  return (
    <div data-sample-scope="">
      <h2 className="c-h2">{FEED.title} <InlineSampleTag /></h2>
      <p className="c-muted">{FEED.lead}</p>
      <ul className="c-feed">
        {FEED.items.map((f) => (
          <li key={f.name}>
            <span className="b-avatar" aria-hidden="true">{f.initials}</span>
            <span><strong>{f.name}</strong> {f.what}</span>
            <span className="c-muted">{f.kind} · {f.when}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RosterList(): React.ReactElement {
  return (
    <div data-sample-scope="">
      <h2 className="c-h2">{ROSTER.title} <InlineSampleTag /></h2>
      <p className="c-muted">{ROSTER.lead}</p>
      <ul className="c-roster">
        {ROSTER.people.map((p) => (
          <li key={p.name}>
            <span className="b-avatar" aria-hidden="true">{p.initials}</span>
            <span><strong>{p.name}</strong><small>{p.team} · {p.velocity}</small></span>
            <span className="c-roster__bar">
              <div className="b-progress__track" role="img" aria-label={`${p.ready} percent ready`}>
                <div className="b-progress__fill" style={{ width: `${p.ready}%` }} />
              </div>
              <small>{p.ready}% ready</small>
            </span>
            <span className="b-badge b-badge--neutral">{p.level}</span>
            <small>{p.points}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WorkspaceTeamBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className}>
      <div className="b-section__inner">
        <div className="c-split"><FeedList /><RosterList /></div>
      </div>
    </section>
  );
}
