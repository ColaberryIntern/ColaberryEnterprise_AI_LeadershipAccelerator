import React, { useState } from 'react';
import { Ic } from '../chrome/chromeParts';

/**
 * Aleem's 3D book (kit `.lp-book[data-book]`): the front, back and spine images on a turning
 * object, and the button that turns it over. Shared by Home's book band (WS1.6) and the /book
 * hero (WS2.8), so the two never drift apart.
 *
 * The flip is his site.js `[data-book-flip]` as React state: the button toggles `is-flipped` on
 * `[data-book]` and swaps its own label. The motion layer (motion/showcaseSections.ts book())
 * spins the book in and tilts it toward the pointer on `.lp-book__spin`, an inner element, so the
 * flip and the motion never fight. Without motion the book is the CSS still pose.
 *
 * `priority` is his book page: the front cover is the hero image, so it loads at once with
 * fetchpriority="high" (no lazy, no async decode). Home keeps every face lazy.
 */

export const BOOK_FRONT_ALT = 'Front cover of Trust Before Intelligence, a book by Ram Katamaraja, CEO of Colaberry Inc. Subtitle: why 95% of AI pilots fail, how 5% succeed.';
export const BOOK_BACK_ALT = 'Back cover: a summary of the book, who it is for, and a note about the author.';
const FRONT_LABEL = 'See the front cover';
const BACK_LABEL = 'See the back cover';

/** Aleem's image paths (assets/img/...) as served by this app (frontend/public/site-v6/img). */
export const BOOK_IMG = {
  front: '/site-v6/img/book-front.webp',
  back: '/site-v6/img/book-back.webp',
  spine: '/site-v6/img/book-spine.webp',
} as const;

const LAZY = { loading: 'lazy', decoding: 'async' } as const;
// React 18 has no fetchPriority prop; the lowercase attribute passes through to the DOM as written.
const HIGH = { fetchpriority: 'high' } as unknown as React.ImgHTMLAttributes<HTMLImageElement>;

export interface Book3dV6Props {
  /** The flip button's classes: Home's ghost button, or the book page's secondary one. */
  readonly buttonClass: string;
  /** The front cover is the page's hero image (the /book page). */
  readonly priority?: boolean;
  /** Extra classes on `.lp-book` (the /book page's flat still cover, bookV6.css). */
  readonly bookClass?: string;
}

export default function Book3dV6({ buttonClass, priority = false, bookClass }: Book3dV6Props): React.ReactElement {
  const [flipped, setFlipped] = useState(false);
  const cls = ['lp-book', bookClass, flipped ? 'is-flipped' : null].filter(Boolean).join(' ');
  return (
    <>
      <div className={cls} data-book="">
        <div className="lp-book__spin"><div className="lp-book__obj">
          <img className="lp-book__face lp-book__front" src={BOOK_IMG.front} width={640} height={960} alt={BOOK_FRONT_ALT} {...(priority ? HIGH : LAZY)} />
          <img className="lp-book__face lp-book__back" src={BOOK_IMG.back} width={640} height={960} alt={BOOK_BACK_ALT} {...LAZY} />
          <img className="lp-book__spine" src={BOOK_IMG.spine} width={81} height={960} alt="" {...LAZY} />
          <span className="lp-book__edge" aria-hidden="true" /><span className="lp-book__top" aria-hidden="true" />
        </div></div>
      </div>
      <button type="button" className={buttonClass} data-book-flip="" data-front={FRONT_LABEL} data-back={BACK_LABEL} onClick={() => setFlipped((f) => !f)}>
        <Ic name="i-cycle" cls="b-icon b-icon--sm" /><span>{flipped ? FRONT_LABEL : BACK_LABEL}</span>
      </button>
    </>
  );
}
