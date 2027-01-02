import React, { useState } from 'react';
import { Ic } from '../../components/publicV2/chrome/chromeParts';

/**
 * DemoPilotTrust - what /demo-pilot shows before it asks for anything (W50).
 *
 * Ali, 2026-12-09 (Q1 A on the Demo Pilot growth research): fix the form before adding channels.
 * The research behind it: most B2B buyers now prefer to find out without a rep (Gartner 2026, 67%),
 * the best-performing demos put no form in front of the example (Navattic 2025), and data privacy
 * is the first worry about AI for IT leaders (Cloudera 2025, 53%), with integration second.
 *
 * 1. SampleBuild: THE DEMO ONLY. History: on 2026-12-09 Ali had the Command Center shown first
 *    ("that's how you imagine the business"). On 2026-12-10 the client emails moved to "no command
 *    center talk, just demo": the demo is a presentation of how the finished product will look and
 *    work, shown inside the client's account in presentation view. On 2026-12-11 Ali approved the
 *    same for this page ("go with your recommendation"), so it shows one sample and says exactly
 *    what the client gets. The image is real platform output for a FICTIONAL company with sample
 *    data; the caption says so, names no client and states no figure. The Command Center stays an
 *    internal and admin tool.
 * 2. PrivacyNote: what the interview needs and does not need, stated as facts about the process.
 *    No claim about model training or certification; those would need the Claim Registry.
 */

/**
 * 2026-12-13 (Ali: "show the Customer Demo instead of the Mgmt Demo... the page that shows
 * what we are building for them"): four slides of a real product demo, the presentation a
 * client opens in their account. From a real build for a commercial HVAC contractor; the
 * slides carry no client name and only sample data, and the caption says so.
 *
 * 2026-12-14 (Ali: "update the demo pilot page with the updated Customer Demo"): recaptured.
 * The four slides here were taken on 2026-12-13, before the product demo learned to name the
 * asset it is building, say who opens which workspace, and ask the delivery questions nobody
 * had answered. A stranger was being shown a demo we no longer ship. These four come from the
 * rebuilt deck and are chosen to answer one question in order: what is it, who opens it, what
 * does a screen look like, and what runs with no screen at all. The slide whose subject is a
 * percentage is deliberately not among them - on a public page a number reads as a promise.
 */
export const SAMPLE_SLIDES: readonly { src: string; alt: string }[] = [
  {
    src: '/images/demo-pilot/sample-product-demo-1.png',
    alt: 'Product demo slide 1: the title slide naming a planned maintenance agreement system, saying how many workspaces the team opens and how many jobs run with no screen, with the service workflow from request to approved invoice beside it. Sample data.',
  },
  {
    src: '/images/demo-pilot/sample-product-demo-2.png',
    alt: 'Product demo slide 2: who uses it. A table of six audiences against the workspace each one opens, how work reaches the system, and the decisions still open about devices and access. Sample data.',
  },
  {
    src: '/images/demo-pilot/sample-product-demo-3.png',
    alt: 'Product demo slide 3: a dispatcher workspace with calls to review and their response windows, above a bar for moving between the six workspaces. Sample data.',
  },
  {
    src: '/images/demo-pilot/sample-product-demo-4.png',
    alt: 'Product demo slide 4: the two jobs that run with no screen, each drawn as a three-step chain. Sample data.',
  },
];

/** The first slide, kept as the page's lead image (tests assert it renders before the form). */
export const SAMPLE_DEMO_SRC = SAMPLE_SLIDES[0].src;

export const PRIVACY_POINTS: readonly string[] = [
  'No data, logins or system access needed. You describe the process in plain words.',
  'No integration to set up. Your demo is built from what you describe, with sample data.',
  'Uploading your own documents is optional.',
];

const FIGURE_STYLE = { margin: 0 } as const;

/**
 * WS2.7: drawn as Aleem's "What you get back" figure (kit demo-pilot.html): his eyebrow, a window
 * panel where his line drawing was, his caption with its "Sample data" badge. The panel holds the
 * real slides as a small presentation viewer: window dots that pick a slide, Back and Next.
 * Styles: demoPilotV6/demoPilotV6.css.
 */
export function SampleBuild({ onOpen }: { onOpen?: (which: 'demo') => void }): React.ReactElement {
  const [i, setI] = useState(0);
  const go = (n: number): void => {
    setI((n + SAMPLE_SLIDES.length) % SAMPLE_SLIDES.length);
    onOpen?.('demo');
  };
  const slide = SAMPLE_SLIDES[i];
  return (
    <figure className="dp6-sample" style={FIGURE_STYLE}>
      <p className="b-eyebrow" id="cbv2-dpx-sample-k">What you get back</p>
      <div className="dp6-viewer">
        <div className="dp6-viewer__bar">
          <span className="dp6-viewer__dots">
            {SAMPLE_SLIDES.map((s, k) => (
              <button
                type="button"
                key={s.src}
                className="dp6-dot"
                onClick={() => go(k)}
                aria-label={`Show slide ${k + 1}`}
                aria-current={k === i ? 'true' : undefined}
              />
            ))}
          </span>
          <span className="dp6-viewer__k">Presentation view</span>
          <span className="dp6-viewer__n" aria-live="polite">{`Slide ${i + 1} of ${SAMPLE_SLIDES.length}`}</span>
        </div>
        <img className="dp6-viewer__img" src={slide.src} width={1440} height={900} loading="lazy" alt={slide.alt} />
        <div className="dp6-viewer__ctl">
          <button type="button" className="b-btn b-btn--secondary b-btn--sm" onClick={() => go(i - 1)} aria-label="Previous slide">‹ Back</button>
          <button type="button" className="b-btn b-btn--secondary b-btn--sm" onClick={() => go(i + 1)} aria-label="Next slide">Next ›</button>
        </div>
      </div>
      <figcaption className="body-sm dp6-sample__cap">
        <strong>Your demo: the product we’d build for you.</strong> A walkthrough of your finished
        application, slide by slide, built from your AI interview around the process you describe. It names what
        the product is, who on your team opens each workspace, and which jobs run with no screen at all. You see it
        by signing in to your AI project page, and it opens in presentation view. Sample from a real build for a
        commercial HVAC contractor, made from public information. <span className="b-badge b-badge--neutral">Sample data, not a client’s</span>
      </figcaption>
    </figure>
  );
}

/** Aleem's checked list (lp-list) by the button. Same three points, same name for assistive tech. */
export function PrivacyNote(): React.ReactElement {
  return (
    <div role="note" aria-label="What the interview needs">
      <ul className="lp-list dp6-privacy">
        {PRIVACY_POINTS.map((p) => (
          <li key={p}>
            <Ic name="i-ok" />
            {p}
          </li>
        ))}
      </ul>
    </div>
  );
}
