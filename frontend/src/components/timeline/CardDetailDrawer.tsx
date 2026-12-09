import React, { useEffect } from 'react';
import { suspendInlinePlayback } from './inlinePlaybackSuspension';
import { useNavigate, useLocation } from 'react-router-dom';
import { TimelineFeedCard } from './TimelineCard';
import CardDetailBody, { type CompleteOpts } from './CardDetailBody';
import type { NextLesson } from './VideoWinCelebration';

/**
 * CardDetailDrawer — the right-slide panel that opens when a student clicks a
 * card. It is now a thin wrapper (scrim + panel) around the shared
 * <CardDetailBody>, which is the single source of truth for "what the student
 * sees" (used identically by the Experience Studio preview and the Timeline
 * editor preview, so they can never diverge).
 */

interface Props {
  card: TimelineFeedCard | null;
  onClose: () => void;
  onComplete?: (card: TimelineFeedCard, opts?: CompleteOpts) => Promise<void> | void;
  /** Admin contexts (Timeline editor / Studio): the SAME popup students get,
   *  with the live-only actions (complete, Enter-workspace nav) disabled. */
  preview?: boolean;
  /** C117: passed to the watch-bar celebration (first-win wording, and the Next button). */
  firstWinPending?: boolean;
  next?: NextLesson | null;
}

const CardDetailDrawer: React.FC<Props> = ({ card, onClose, onComplete, preview, firstWinPending, next }) => {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    // Lock the page behind the drawer so the pop-up is a SINGLE scroll — not the
    // drawer AND the classroom page both scrolling.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Stop the media tiles playing behind the drawer. The Open button already
    // pauses the tile it was clicked on, but the tile's own viewport effect set
    // it straight back: it is still geometrically in the viewport, just covered.
    // See inlinePlaybackSuspension for why this is a signal from here rather
    // than a prop threaded down to the tile.
    const releasePlayback = suspendInlinePlayback();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      releasePlayback();
    };
  }, [card, onClose]);

  if (!card) return null;

  // The scrim + panel styles (and the design tokens they use) are scoped under
  // `.tl-de`. The drawer is often mounted OUTSIDE the feed's `.tl-de` wrapper
  // (e.g. TodayShell renders it as a sibling of the feed), so without this scope
  // the fixed scrim gets NO styling — it renders invisible while `body` scroll is
  // locked, i.e. the page freezes. `display:contents` provides the scope without
  // adding a layout box.
  return (
    <div className="tl-de" style={{ display: 'contents' }}>
      <div className="tld-scrim" onClick={onClose}>
        <aside className="tld-panel" role="dialog" aria-modal="true" aria-label={card.title} onClick={(e) => e.stopPropagation()}>
          <CardDetailBody
            card={card}
            preview={preview}
            autoplayVideo
            onClose={onClose}
            firstWinPending={!preview && firstWinPending}
            next={preview ? null : next}
            onComplete={preview || !onComplete ? undefined : (opts) => onComplete(card, opts)}
            onEnterWorkspace={preview ? undefined : () => navigate(`/portal/runtime/${card.id}`, { state: { from: location.pathname } })}
          />
        </aside>
      </div>
    </div>
  );
};

export default CardDetailDrawer;
