import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import HeroBand from './homeV6/HeroBand';
import RibbonsBand from './homeV6/RibbonsBand';
import GrowBand from './homeV6/GrowBand';
import ServicesBand from './homeV6/ServicesBand';
import HowBand from './homeV6/HowBand';
import BookBand from './homeV6/BookBand';
import PlatformBand from './homeV6/PlatformBand';
import ProofBand from './homeV6/ProofBand';
import { HOME_LINKS } from './homeV6/homeV6Links';
/*
 * Kept imported although the new Home uses none of their classes: App.tsx imports this page
 * eagerly, so these sheets have always been in the main CSS bundle, and other V2 pages lean on
 * them without importing them (HowItWorksV2 renders homeV2Sections' DemoPilotSection, styled in
 * homeV2.css). Dropping them here would restyle those pages. They go when those pages are
 * ported (Release 2); every rule in them is scoped to cbv2- classes the v6 Home does not carry.
 */
import './homeV2.css';
import '../../components/publicV2/heroV8.css';
import '../../components/publicV2/engineModel.css';

/**
 * HomeV2: the Home page, now Aleem's v6 Home (WS1.6; kit src/pages/index.html), on '/'.
 *
 * The markup and class names are his, band for band, in his order: hero (card stack, headline,
 * rollout board, three steps), ribbons, two ways to grow, Build/Guide/Train, how it works, the
 * book, the platform, the proof ledger, the closing band. His links are rewritten to the live
 * addresses (homeV6/homeV6Links.ts) and the live Home's calls to action keep their destinations.
 *
 * `data-v6` marks the page root: boxModel.css gives his markup back the browser's content-box
 * sizing inside it, as it does for the v6 header and footer. Section backgrounds: build.py runs
 * surfaces() on every page except index.html, because Home's sections carry their own looks; the
 * same holds here, and __tests__/HomeV2.test.tsx proves surfaces() leaves this markup unchanged.
 *
 * '/' is in V6_PORTED_ROUTES, so Home takes the dark theme and shows the theme toggle. It carries
 * `.lp-hero`, so the motion layer runs here (useShowcaseMotion in PublicLayoutV2), never under
 * reduced motion, and with a still hero where WebGL is unavailable.
 *
 * Governance: the figures and product surface that need a claim render only while it is
 * publishable on '/' (BookBand, PlatformBand, ProofBand); a band without its claim is left out,
 * never shown with a zero. Sample figures are labeled "Sample", "Sample data" or "Illustration".
 */
function HomeV2(): React.ReactElement {
  return (
    <>
      <SeoV2
        title="We build, guide and train your company into AI."
        description={
          'A custom application designed around your business, or workflows that automate ' +
          'the way your teams work. We find where the ROI is, prove it with a pilot, then keep ' +
          'going department by department. The value each win returns can help pay for the next.'
        }
      />
      <div data-v6="">
        <HeroBand />
        <RibbonsBand />
        <GrowBand />
        <ServicesBand />
        <HowBand />
        <BookBand />
        <PlatformBand />
        <ProofBand />
        <CtaV6 demoPilot={HOME_LINKS.demoPilot} startTraining={HOME_LINKS.startTraining} />
      </div>
    </>
  );
}

export default HomeV2;
