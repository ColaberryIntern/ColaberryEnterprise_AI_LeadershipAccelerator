import React from 'react';
import { ChromeLink, Ic } from '../chrome/chromeParts';

/**
 * Aleem's closing band (kit src/partials/cta.html, `#start`): "Start here", the headline, what to
 * bring, two buttons, and the "What to bring" ticket. Shared: every v6 page that ends on it
 * renders this component (Home first, WS1.6); the V2 pages keep ClosingCtaV5 until they are
 * ported. The motion layer grows the band into place (`#start .b-section__inner`) and reads out
 * the ticket rows; without motion it is the finished band.
 *
 * Destinations are the live closing band's (ClosingCtaV5): "Book a demo pilot" -> /demo-pilot,
 * "Start training" -> /try. His label already avoids the word the copy ratchet counts.
 */

export interface CtaV6Props {
  /** The primary button's address. */
  readonly demoPilot?: string;
  /** The secondary button's address. */
  readonly startTraining?: string;
  /** The secondary button's label, where a page keeps its live one (Pricing). */
  readonly secondaryLabel?: string;
  /** The line under the headline, where a page carries Aleem's longer wording (Pricing). */
  readonly body?: string;
}

const S = {
  eyebrow: { color: 'var(--accent-contrast)', opacity: '0.85' },
  title: { maxWidth: '760px', textWrap: 'balance' },
  body: { maxWidth: '640px' },
  sign: { margin: 'var(--space-6) 0 0', fontSize: '14px', color: 'var(--accent-contrast)', opacity: '0.85' },
} as const;

const BRING = ['One process', 'What it costs you today', 'What you need it to return'];
const BODY = 'Bring one process and two numbers. We will show you the demo pilot that proves it.';

export default function CtaV6({
  demoPilot = '/demo-pilot', startTraining = '/try', secondaryLabel = 'Start training', body = BODY,
}: CtaV6Props): React.ReactElement {
  return (
    <section className="b-section lp-sec" id="start" aria-labelledby="c-t">
      <div className="b-section__inner b-cta">
        <div>
          <p className="b-eyebrow" style={S.eyebrow}>Start here</p>
          <h2 className="b-cta__title" id="c-t" style={S.title as React.CSSProperties}>See AI run on one of your processes, before you commit to anything.</h2>
          <p className="b-cta__body" style={S.body}>{body}</p>
          <div className="b-btn-row">
            <ChromeLink className="b-btn" href={demoPilot}>Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
            <ChromeLink className="b-btn b-btn--ghost" href={startTraining}>{secondaryLabel}</ChromeLink>
          </div>
          <p style={S.sign}>Build · Guide · Train, with Claude Code</p>
        </div>
        <div className="lp-ticket">
          <p className="lp-ticket__head">What to bring</p>
          <ol className="lp-ticket__list">{BRING.map((b) => <li key={b}>{b}</li>)}</ol>
          <p className="lp-ticket__get"><Ic name="i-ok" /><span><strong>What you get</strong>The demo pilot that proves it</span></p>
        </div>
      </div>
    </section>
  );
}
