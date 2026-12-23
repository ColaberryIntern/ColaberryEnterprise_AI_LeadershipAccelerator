import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { NEEDS_YOU_TOP, needsYouSpoken, type NeedsYouView } from '../../../adminOs/needsYou';

/**
 * The purple "needs a human" badge (AN3.2). Purple is reserved for asks, so it never means status. The number is
 * hidden from screen readers and replaced by words ("12 need you"); unknown reads as "count unavailable".
 * `soft`: the quieter version on a collapsed group header.
 */
export function NeedsYouBadge({ count, soft }: { count: number | null; soft?: boolean }) {
  if (count === null) {
    return (
      <span className="admin-nav-badge admin-nav-badge--unknown" title="Could not count this queue right now" data-testid="needs-you-badge">
        <span aria-hidden="true">?</span>
        <span className="visually-hidden">, count unavailable</span>
      </span>
    );
  }
  if (count <= 0) return null;
  return (
    <span className={`admin-nav-badge${soft ? ' admin-nav-badge--soft' : ''}`} data-testid="needs-you-badge">
      <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
      <span className="visually-hidden">, {needsYouSpoken(count)}</span>
    </span>
  );
}

/**
 * The Needs you group above Home: one row per queue waiting on this viewer, biggest first, each linking to the queue.
 * Five rows, then "Show N more". Every row at 0 says so in words, so an empty group never reads as broken.
 */
export function NeedsYouGroup({ view, onNavigate }: { view: NeedsYouView; onNavigate: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? view.items : view.items.slice(0, NEEDS_YOU_TOP);
  const more = view.items.length - NEEDS_YOU_TOP;
  return (
    <section className="admin-nav-group admin-nav-needs" data-testid="needs-you" aria-labelledby="admin-nav-needs-title">
      <h2 className="admin-nav-needs__title" id="admin-nav-needs-title">
        <i className="ri-hand-heart-line" aria-hidden="true" />
        <span>Needs you</span>
        <NeedsYouBadge count={view.total} />
      </h2>
      {view.allClear ? (
        <p className="admin-nav-needs__clear" data-testid="needs-you-clear">All clear. Nothing waiting on you.</p>
      ) : (
        <ul className="admin-nav-needs__rows">
          {shown.map((r) => (
            <li key={r.key}>
              <Link to={r.href} className="admin-nav-link admin-nav-needs__row" onClick={onNavigate} data-needs-you={r.key}>
                <span className="admin-nav-needs__label">{r.label}</span>
                <NeedsYouBadge count={r.count} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <button type="button" className="admin-nav-needs__more" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
          {showAll ? 'Show fewer' : `Show ${more} more`}
        </button>
      )}
    </section>
  );
}

/** Railed: one hand icon with the total. Clicking it opens the sidebar, where the rows are. */
export function RailNeedsYouButton({ view, onExpand }: { view: NeedsYouView; onExpand: () => void }) {
  const label = view.total > 0 ? `Needs you: ${needsYouSpoken(view.total)}. Expand navigation to see them.` : 'Needs you: all clear. Expand navigation.';
  return (
    <div className="admin-nav-needs admin-nav-needs--rail">
      <button type="button" className="admin-rail-needs-btn" onClick={onExpand} aria-label={label} title={label} data-testid="rail-needs-you">
        <i className="ri-hand-heart-line" aria-hidden="true" />
        {view.total > 0 && <span className="admin-nav-badge admin-nav-badge--rail" aria-hidden="true">{view.total > 99 ? '99+' : view.total}</span>}
      </button>
    </div>
  );
}
