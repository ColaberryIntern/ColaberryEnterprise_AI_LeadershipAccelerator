import React, { useState } from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { canShow } from '../../../components/publicV2/Claim';
import { css } from './homeV6Css';
import { HOME_IMG, HOME_LINKS } from './homeV6Links';

/**
 * "Trust before intelligence." (kit src/pages/index.html, `#book`): the dark island with the 3D
 * book, the two figures and the argument.
 *
 * GOVERNED. The 95% and 5% are what the book argues, not our own statistic. The registry allows
 * them only in that attributed form (`book.trust.attributed`, whose wording is the sentence in the
 * c8 cell below). If that claim is not publishable on '/', the whole band is left out: the figures
 * are never shown bare and never replaced by a zero. `research.book95`, the bare form, stays
 * blocked.
 *
 * The cover flip is Aleem's site.js `[data-book-flip]` as React state: the button toggles
 * `is-flipped` on `[data-book]` and swaps its own label. The motion layer (showcaseSections.ts
 * book()) spins the book in and tilts it toward the pointer on an inner element, so the two never
 * fight. The `.b-figure__value` figures count up under motion (showcaseExtras.ts) and are
 * restored on route change.
 */

export const BOOK_CLAIM = 'book.trust.attributed';
const ROUTE = '/';

const S = {
  section: css('background: var(--bg); color: var(--fg)'),
  head: css('margin-bottom: var(--space-12)'),
  title: css('margin: 0'),
  accent: css('color: var(--accent)'),
  bookCell: css('align-items: center; justify-content: center; gap: var(--space-6)'),
  end: css('justify-content: flex-end'),
  center: css('justify-content: center'),
  figMuted: css('font-size: 61px; letter-spacing: -0.03em; color: var(--fg-muted)'),
  figInherit: css('font-size: 61px; letter-spacing: -0.03em; color: inherit'),
  quote: css('margin: 0; font-size: 19px; line-height: 1.5; max-width: 660px'),
  argue: css('margin: 0; color: var(--fg-muted); max-width: 660px'),
  lessons: css('list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr)); gap: var(--space-6)'),
  lesson: css('border-top: 1px solid var(--line-strong); padding-top: var(--space-3); font-size: 16px; line-height: 1.4'),
  lessonK: css('display: block; margin-bottom: 6px'),
  byCell: css('justify-content: space-between; gap: var(--space-6)'),
  by: css('display: flex; align-items: center; gap: var(--space-3)'),
  avatar: css('width: 44px; height: 44px; border-color: var(--bg)'),
  byText: css('font-size: 14px; line-height: 1.4; color: var(--fg-muted)'),
  byName: css('display: block; color: var(--fg); font-size: 15px'),
};

const LESSONS = ['Prove one process before scaling to ten.', 'Work inside the systems you already run.', 'Measure readiness by what shipped, not who attended.'];
const FRONT_LABEL = 'See the front cover';
const BACK_LABEL = 'See the back cover';

function BookCell(): React.ReactElement {
  const [flipped, setFlipped] = useState(false);
  return (
    <div className="lp-cell lp-c4 lp-r2 lp-bookcell" style={S.bookCell}>
      <div className={flipped ? 'lp-book is-flipped' : 'lp-book'} data-book="">
        <div className="lp-book__spin"><div className="lp-book__obj">
          <img className="lp-book__face lp-book__front" src={HOME_IMG.bookFront} width={640} height={960} alt="Front cover of Trust Before Intelligence, a book by Ram Katamaraja, CEO of Colaberry Inc. Subtitle: why 95% of AI pilots fail, how 5% succeed." loading="lazy" decoding="async" />
          <img className="lp-book__face lp-book__back" src={HOME_IMG.bookBack} width={640} height={960} alt="Back cover: a summary of the book, who it is for, and a note about the author." loading="lazy" decoding="async" />
          <img className="lp-book__spine" src={HOME_IMG.bookSpine} width={81} height={960} alt="" loading="lazy" decoding="async" />
          <span className="lp-book__edge" aria-hidden="true" /><span className="lp-book__top" aria-hidden="true" />
        </div></div>
      </div>
      <button type="button" className="b-btn b-btn--ghost b-btn--sm" data-book-flip="" data-front={FRONT_LABEL} data-back={BACK_LABEL} onClick={() => setFlipped((f) => !f)}>
        <Ic name="i-cycle" cls="b-icon b-icon--sm" /><span>{flipped ? FRONT_LABEL : BACK_LABEL}</span>
      </button>
    </div>
  );
}

export default function BookBand(): React.ReactElement | null {
  if (!canShow(BOOK_CLAIM, ROUTE)) return null;
  return (
    <section className="b-section lp-sec" id="book" data-theme="dark" aria-labelledby="b-t" style={S.section}>
      <div className="b-section__inner">
        <div style={S.head}>
          <p className="b-eyebrow">The book behind the method</p>
          <h2 className="b-section__title" id="b-t" style={S.title}>Trust before <span style={S.accent}>intelligence.</span></h2>
        </div>
        <div className="lp-bento">
          <BookCell />
          <div className="lp-cell lp-c4" style={S.end}><div className="b-figure"><span className="b-figure__value" style={S.figMuted}>95%</span><span className="b-figure__label">of AI pilots fail, according to the book</span></div></div>
          <div className="lp-cell lp-cell--accent lp-cell--spark lp-c4" style={S.end}><div className="b-figure"><span className="b-figure__value" style={S.figInherit}>5%</span><span className="b-figure__label">succeed. The book asks what they do differently</span></div></div>
          <div className="lp-cell lp-c8" style={S.center}>
            <p style={S.quote}><em>Trust Before Intelligence</em>, by Colaberry CEO Ram Katamaraja, asks why 95% of AI pilots fail and what the 5% do differently.</p>
            <p style={S.argue}>Ram Katamaraja’s argument is the reason we work the way we do: an organization comes to trust its AI the same way it comes to trust its people, by seeing what they have actually shipped. That is why we start with a demo pilot you can see running, and why we move one leader at a time instead of announcing a transformation.</p>
          </div>
          <div className="lp-cell lp-c8" style={S.center}>
            <ul style={S.lessons}>
              {LESSONS.map((l) => <li style={S.lesson} key={l}><span className="b-eyebrow" style={S.lessonK}>In practice</span>{l}</li>)}
            </ul>
          </div>
          <div className="lp-cell lp-c4" style={S.byCell}>
            <div style={S.by}>
              <span className="b-avatar" style={S.avatar}>RK</span>
              <span style={S.byText}><strong style={S.byName}>Ram Katamaraja</strong>CEO, Colaberry · author of Trust Before Intelligence</span>
            </div>
            <ChromeLink className="b-btn b-btn--secondary" href={HOME_LINKS.book}>Read about the book<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
          </div>
        </div>
      </div>
    </section>
  );
}
