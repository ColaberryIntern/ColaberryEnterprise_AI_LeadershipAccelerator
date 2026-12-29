import React from 'react';
import type { FitRow, Rating, Statement } from '../../services/connectReviewApi';

/**
 * SC6.3 read-only sections of "Ready to connect": what is known (each line tagged in words: They told you, From the card,
 * From their website with the page read, Assumption), where Ali can help (a bar plus the word), and what their card
 * holds. Color is never the only signal: every tag and rating is printed.
 */
export const RATING_WORD: Record<Rating, string> = { high: 'High', possible: 'Possible', low: 'Low' };

export function KnownSection({ statements, website, reason }: { statements: Statement[]; website: string | null; reason: string | null }): React.ReactElement {
  return (
    <section className="sc-panel" aria-labelledby="sc-known">
      <h2 id="sc-known">What you know</h2>
      {statements.length === 0 ? <p className="sc-hint">Nothing beyond the card yet.</p> : (
        <ul className="scr-known">
          {statements.map((s, i) => (
            <li key={`${s.origin}-${i}`}>
              <span className={`scr-src scr-src-${s.origin}`}>{s.label}</span>
              <span className="scr-text">{s.text}{s.page && <small> {s.page}</small>}</span>
            </li>
          ))}
        </ul>
      )}
      {website && <p className="sc-hint">{website}</p>}
      {reason && <p className="sc-hint">{reason}</p>}
    </section>
  );
}

export function FitSection({ fit }: { fit: FitRow[] }): React.ReactElement {
  return (
    <section className="sc-panel" aria-labelledby="sc-fit">
      <h2 id="sc-fit">Where you can help</h2>
      <ul className="scr-fit">
        {fit.map((f) => (
          <li key={f.offering} title={f.why}>
            <span className="scr-fit-label">{f.label}</span>
            <span className={`scr-bar scr-bar-${f.rating}`} aria-hidden="true" />
            <b className="scr-level">{RATING_WORD[f.rating]}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function IncludesSection({ includes }: { includes: string[] }): React.ReactElement {
  return (
    <section className="sc-panel" aria-labelledby="sc-includes">
      <h2 id="sc-includes">Their card includes</h2>
      <ul className="scr-checks">
        {includes.map((x) => <li key={x}><i className="ri-check-line" aria-hidden="true" />{x}</li>)}
      </ul>
    </section>
  );
}
