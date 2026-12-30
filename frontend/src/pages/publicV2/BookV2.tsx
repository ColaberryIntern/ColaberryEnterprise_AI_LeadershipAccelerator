import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import BookHeroBand from './bookV6/BookHeroBand';
import BookIdeasBand from './bookV6/BookIdeasBand';
import BookAuthorBand from './bookV6/BookAuthorBand';
import { BOOK_LINKS, BOOK_ROUTE, BOOK_SEO } from './bookV6/bookV6Copy';
import './bookV6/bookV6.css';

export { EBOOK_FORM_TYPE, EBOOK_LEAD_SOURCE, EBOOK_URL, ebookIsServed, ebookLeadPayload } from './bookV6/ebookLead';

/**
 * BookV2 (/book): Aleem's v6 book.html (WS2.8), Trust Before Intelligence and the three ideas from
 * it that shape every engagement.
 *
 * Bands, in order: the hero with the 3D book (shared with Home, components/publicV2/v6/Book3dV6),
 * the three ideas, the author island with the e-book panel, and the shared closing band (CtaV6).
 * His classes and order, split into pages/publicV2/bookV6/.
 *
 * Kept from the live page: the e-book request form (shown once the PDF is served, as it is today;
 * his page says "Coming soon"), the attributed 95% statistic through the claims registry, every
 * destination (bookV6Copy.ts) and the SEO title and description.
 *
 * `data-v6` marks the page root. Section backgrounds come from surfaceClasses() (his page: the
 * ideas band takes dots). '/book' is in V6_PORTED_ROUTES.
 */
export function BookV2(): React.ReactElement {
  const [, ideas] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero c-heroSec' },
    { className: 'b-section b-section--alt lp-sec', id: 'ideas' },
  ]);
  return (
    <>
      <SeoV2 title={BOOK_SEO.title} description={BOOK_SEO.description} route={BOOK_ROUTE} />
      <div data-v6="">
        <BookHeroBand />
        <BookIdeasBand className={ideas} />
        <BookAuthorBand />
        <CtaV6 demoPilot={BOOK_LINKS.demoPilot} />
      </div>
    </>
  );
}

export default BookV2;
