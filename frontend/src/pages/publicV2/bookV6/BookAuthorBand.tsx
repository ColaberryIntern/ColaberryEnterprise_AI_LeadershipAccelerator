import React from 'react';
import { ChromeLink } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';
import BookEbookCard from './BookEbookCard';
import { BOOK_LINKS } from './bookV6Copy';

/**
 * About the author (kit book.html `#copy`): his dark island with the author's name and role, the
 * button to talk about the ideas, and the e-book panel. The author line is the live page's (and
 * his): name and role only. No bio is invented.
 */
const ISLAND = css('background: var(--bg); color: var(--fg)');

export default function BookAuthorBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-island" id="copy" data-theme="dark" style={ISLAND}>
      <div className="b-section__inner">
        <div className="c-split">
          <div>
            <p className="b-eyebrow">About the author</p>
            <h2 className="c-h2">Ram Katamaraja</h2>
            <p className="c-muted">CEO of Colaberry, and the author of Trust Before Intelligence.</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn b-btn--secondary" href={BOOK_LINKS.demoPilot}>Talk to us about the ideas</ChromeLink>
            </div>
          </div>
          <BookEbookCard />
        </div>
      </div>
    </section>
  );
}
