import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { CommandCenterArt } from './platformArt';
import { PLATFORM_LINKS } from './platformV6Data';

/**
 * The Platform hero (kit src/pages/platform.html, first section): crumbs, the title with its
 * accent phrase, the lead, two buttons, and the sketched Command Center beside them. His markup
 * and words, which are the live page's words. "Open a company workspace" keeps the live
 * destination (/try, the real workspace); "See what is inside" jumps to the first role view.
 *
 * THE PICTURE. The V2 hero showed the Command Center screenshot (Ali, 2026-12-05). His design
 * draws the Command Center as a sketched card labeled "Sample data" instead; this follows his
 * design (reported in WS2.3). The screenshot file stays in public/site-v2/.
 */
export default function PlatformHeroBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero c-heroSec">
      <div className="b-section__inner">
        <p className="b-crumbs">
          <ChromeLink href={PLATFORM_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Platform</span>
        </p>
        <div className="c-hero">
          <div>
            <h1 className="b-hero__title c-hero__title">See your company move to AI, <span className="c-accent">department by department.</span></h1>
            <p className="c-hero__lead">One place for every leader’s projects, every workflow, every application release and every person learning, whether we build it, guide it or train it.</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={PLATFORM_LINKS.workspace}>Open a company workspace<Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" /></ChromeLink>
              <a className="b-btn b-btn--secondary" href={PLATFORM_LINKS.inside}>See what is inside</a>
            </div>
          </div>
          <div className="c-hero__aside"><CommandCenterArt /></div>
        </div>
      </div>
    </section>
  );
}
