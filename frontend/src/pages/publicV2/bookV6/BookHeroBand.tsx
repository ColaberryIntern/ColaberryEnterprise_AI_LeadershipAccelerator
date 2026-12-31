import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import Book3dV6 from '../../../components/publicV2/v6/Book3dV6';
import { publicClaim } from '../../../config/claimsRegistry';
import { BOOK_CLAIM, BOOK_LINKS, BOOK_ROUTE } from './bookV6Copy';

/**
 * The /book hero (kit book.html, first section): crumbs, the title with its accent word, the lead,
 * the argument, the byline, two buttons, and the 3D book with its flip button. His markup and
 * classes; the book is Book3dV6, shared with Home.
 *
 * GOVERNED LEAD. The 95% and 5% are what the book argues, not our own statistic. The lead is the
 * registry claim `book.trust.attributed`, which is his lead word for word; if that claim is ever
 * pulled the line is dropped, never rewritten or shown bare (as on the live page).
 *
 * Still cover: `bk6-flat` lays the book flat, front facing, when the visitor asks for reduced
 * motion (bookV6.css). With motion the showcase layer spins it in and tilts it (Book3dV6).
 *
 * W19: the breadcrumb is the only small line above the title (heroSingleLabel.test.ts).
 */
export default function BookHeroBand(): React.ReactElement {
  const lead = publicClaim(BOOK_CLAIM, BOOK_ROUTE);
  return (
    <section className="b-section lp-sec lp-hero c-heroSec">
      <div className="b-section__inner">
        <p className="b-crumbs">
          <ChromeLink href={BOOK_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">The book</span>
        </p>
        <div className="c-hero">
          <div>
            <h1 className="b-hero__title c-hero__title">Trust before <span className="c-accent">intelligence.</span></h1>
            {lead ? <p className="c-hero__lead">{lead}</p> : null}
            <p className="c-hero__lead">
              Ram Katamaraja’s argument is the reason we work the way we do: an organization comes to trust its AI the same way it
              comes to trust its people, by seeing what they have actually shipped. That is why we start with a demo pilot you can
              see running, and why we move one leader at a time instead of announcing a transformation.
            </p>
            <p className="c-byline">
              <span className="b-avatar" aria-hidden="true">RK</span>
              <span><strong>Ram Katamaraja</strong>CEO, Colaberry · author of Trust Before Intelligence</span>
            </p>
            <div className="b-btn-row">
              <a className="b-btn" href={BOOK_LINKS.ebook}>Get the e-book<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></a>
              <a className="b-btn b-btn--secondary" href={BOOK_LINKS.ideas}>The ideas in practice</a>
            </div>
          </div>
          <div className="c-hero__aside">
            <Book3dV6 buttonClass="b-btn b-btn--secondary b-btn--sm" priority bookClass="bk6-flat" />
          </div>
        </div>
      </div>
    </section>
  );
}
