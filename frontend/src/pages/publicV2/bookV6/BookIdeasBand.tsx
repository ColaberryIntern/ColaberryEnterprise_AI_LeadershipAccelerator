import React from 'react';
import { BOOK_IDEAS } from './bookV6Copy';

/**
 * "Three ideas from the book that shape every engagement." (kit book.html `#ideas`): his ledger,
 * each idea with its "So we" line. The section's background is handed out by surfaceClasses() in
 * BookV2 (his page: dots).
 */
export default function BookIdeasBand({ className }: { className: string }): React.ReactElement {
  return (
    <section className={className} id="ideas">
      <div className="b-section__inner">
        <div className="c-head">
          <div>
            <p className="b-eyebrow">From the page to the work</p>
            <h2 className="b-section__title">Three ideas from the book that shape every engagement.</h2>
          </div>
        </div>
        <ol className="lp-ledger c-ideas">
          {BOOK_IDEAS.map((idea) => (
            <li key={idea.n}>
              <span className="lp-ledger__n">{idea.n}</span>
              <h3>{idea.title}</h3>
              <p>{idea.why}</p>
              {/* One text node after the label, as his markup has: split into " " and the text, the line shapes differently. */}
              <p className="c-sowe"><strong>So we</strong>{` ${idea.soWe}`}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
