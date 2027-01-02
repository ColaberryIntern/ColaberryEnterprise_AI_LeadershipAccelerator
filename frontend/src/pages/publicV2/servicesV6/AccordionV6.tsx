import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';

/**
 * Aleem's `b-accordion` (kit docs/COMPONENTS.md): native <details>, so it opens and closes with
 * no script and reads as a disclosure to assistive technology. Two variants, both his:
 *   - the hand-written Services page: a regular chevron and the answer as bare text;
 *   - the generated service pages (tools/components.py): a small chevron and the answer in a <p>.
 */

export interface AccordionItem {
  readonly q: string;
  /** Text, or nodes where part of the answer is a figure read from config (the Pricing FAQ). */
  readonly a: React.ReactNode;
}

export default function AccordionV6({ items, generated = false }: {
  readonly items: readonly AccordionItem[];
  /** The tools/components.py variant (service pages). */
  readonly generated?: boolean;
}): React.ReactElement {
  return (
    <div className="b-accordion">
      {items.map((f) => (
        <details className="b-accordion__item" key={f.q}>
          <summary className="b-accordion__head">{f.q}<Ic name="i-chev" cls={generated ? 'b-icon b-icon--sm' : 'b-icon'} /></summary>
          <div className="b-accordion__body">{generated ? <p>{f.a}</p> : f.a}</div>
        </details>
      ))}
    </div>
  );
}
