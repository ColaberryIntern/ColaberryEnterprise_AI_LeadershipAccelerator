import React from 'react';
import { ChromeLink, Ic } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';
import { trackEvent } from '../../../utils/tracker';
import { ACCENT, HOW_LINKS } from './howV6Parts';

/**
 * The How it works hero (kit src/pages/how-it-works.html, first section): crumbs, the title with
 * its accent phrase, the lead and two buttons. Aleem's copy, which is the live page's copy word
 * for word. The demo-pilot button keeps the live destination and the live `cta_click` event.
 */

const S = {
  hero: css('padding-top: var(--space-8)'),
  crumbs: css('margin: 0 0 var(--space-8)'),
  row: css('display: flex; flex-wrap: wrap; gap: var(--space-8) var(--space-16); align-items: flex-start'),
  title: css('flex: 999 1 560px; min-width: 0; margin: 0'),
  side: css('flex: 1 1 340px; min-width: 0; padding-top: var(--space-2)'),
  lead: css('margin: 0 0 var(--space-6); font-size: 17px; max-width: 480px'),
};

export const HOW_ROUTE = '/how-it-works';

function onEnquire(): void {
  trackEvent('cta_click', { cta_name: 'how_it_works_enquiry', page: HOW_ROUTE });
}

export default function HowHeroBand(): React.ReactElement {
  return (
    <section className="b-section lp-sec lp-hero" style={S.hero}>
      <div className="b-section__inner">
        <p className="b-crumbs" style={S.crumbs}>
          <ChromeLink href={HOW_LINKS.home}>Home</ChromeLink>
          <span aria-hidden="true">/</span>
          <span aria-current="page">How it works</span>
        </p>
        <div style={S.row}>
          <h1 className="b-hero__title" style={S.title}>Find the ROI. Prove it. <span style={ACCENT}>Roll it out, leader by leader.</span></h1>
          <div style={S.side}>
            <p className="b-hero__lead" style={S.lead}>The same three steps whether you choose Build, Guide or Train, and whether you go department by department or company-wide. Fund the next step from your budget, from the value the last one returned, or both.</p>
            <div className="b-btn-row">
              <ChromeLink className="b-btn" href={HOW_LINKS.demoPilot} onClick={onEnquire} data-track="how_it_works_enquiry">Book a demo pilot<Ic name="i-arrow" cls="b-icon b-icon--trail" /></ChromeLink>
              <ChromeLink className="b-btn b-btn--secondary" href={HOW_LINKS.services}>See the three services</ChromeLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
