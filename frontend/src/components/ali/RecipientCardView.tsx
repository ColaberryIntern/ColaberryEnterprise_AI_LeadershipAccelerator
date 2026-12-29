import React from 'react';
import type { RecipientCard } from '../../services/connectReviewApi';
import './recipientCard.css';

/**
 * The personalized card a contact sees (SC6.3 Preview; SC6.5's /ali/p/:token page renders the same component). It takes
 * only the frozen recipient payload, so what Ali previews is what the contact opens. Tags are words, never color alone.
 */
interface Props {
  card: RecipientCard;
  preview?: boolean;
  /** SC6.5: on the contact's page each opportunity opens its blueprint. Left out (Preview), the titles are plain text. */
  onOpen?: (key: string) => void;
}

export default function RecipientCardView({ card, preview = false, onOpen }: Props): React.ReactElement {
  return (
    <article className="rc-card" aria-label={preview ? 'Preview of their card' : 'Your card from Ali Muwwakkil'}>
      <header className="rc-head">
        <h3>{card.greeting}</h3>
        <p>{card.intro}</p>
        {card.company && <p className="rc-for">Prepared for {card.company}</p>}
      </header>
      {card.opportunities.length > 0 && (
        <section aria-label="AI opportunities">
          <ul className="rc-opps">
            {card.opportunities.map((o) => (
              <li key={o.key}>
                <span className={`rc-tag ${o.tag === 'We talked about this' ? 'rc-tag-talked' : 'rc-tag-common'}`}>{o.tag}</span>
                {onOpen ? (
                  <button type="button" className="rc-open" onClick={() => onOpen(o.key)}>
                    <b>{o.title}</b><span className="rc-blurb">{o.blurb}</span>
                    <span className="rc-go">See how it works<i className="ri-arrow-right-line" aria-hidden="true" /></span>
                  </button>
                ) : (
                  <>
                    <b>{o.title}</b>
                    <span className="rc-blurb">{o.blurb}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {card.moreWays.length > 0 && (
        <section aria-label="More ways we can work together">
          <h4>More ways we can work together</h4>
          <ul className="rc-ways">
            {card.moreWays.map((w) => <li key={w.offering}>{w.label}{w.reason && <i> {w.reason}</i>}</li>)}
          </ul>
        </section>
      )}
      <footer className="rc-by">{card.preparedBy}</footer>
    </article>
  );
}
