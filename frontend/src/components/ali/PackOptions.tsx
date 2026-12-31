import React from 'react';
import type { CardPackOption } from '../../services/aliCardApi';

/**
 * SP2.1: the live Solution Packs as gold-star options on the card, ranked above the analyzed-projection opportunities
 * because each one is a working demo, not an estimate. The star is never the only signal: every option also says
 * "Working demo" in words. No packs: nothing renders, so the card is exactly as it was.
 */
export const PACKS_HEADING = 'Try a working demo';
export const PACK_TAG = 'Working demo';

interface Props {
  packs: ReadonlyArray<CardPackOption>;
  onOpen: (pack: CardPackOption, from: HTMLButtonElement) => void;
  /** Heading level: an h2 on the card itself, an h3 inside "Your opportunities". */
  level?: 2 | 3;
}

export default function PackOptions({ packs, onOpen, level = 2 }: Props): React.ReactElement | null {
  if (packs.length === 0) return null;
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section className="ac-packs" aria-label={PACKS_HEADING}>
      <Heading className="ac-h ac-packs-h"><i className="ri-star-fill" aria-hidden="true" />{PACKS_HEADING}</Heading>
      <ol className="ac-opps">
        {packs.map((p) => (
          <li key={p.slug}>
            <button type="button" className="ac-opp ac-opp-pack" data-tag="pack" onClick={(e) => onOpen(p, e.currentTarget)}>
              <span className="ac-rk ac-star"><i className="ri-star-fill" aria-hidden="true" /></span>
              <b>{p.headline}</b>
              <i className="ac-go ri-arrow-right-s-line" aria-hidden="true" />
              <span className="ac-why ac-why-pack">{PACK_TAG}</span>
              <span className="ac-blurb">{p.tagline}</span>
              <span className="ac-val">Try it live with your business name</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
