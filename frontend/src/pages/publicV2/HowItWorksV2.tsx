import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import HowHeroBand, { HOW_ROUTE } from './howItWorksV6/HowHeroBand';
import HowStepsBand from './howItWorksV6/HowStepsBand';
import HowPaceBand from './howItWorksV6/HowPaceBand';
import HowFundBand from './howItWorksV6/HowFundBand';
import HowGrowBand from './howItWorksV6/HowGrowBand';
import HowValueBand from './howItWorksV6/HowValueBand';
import HowFaqBand from './howItWorksV6/HowFaqBand';

/**
 * HowItWorksV2 (/how-it-works): Aleem's v6 How it works page (WS2.2; kit
 * src/pages/how-it-works.html), band for band, in his order, on the live address:
 *   hero, the three steps (#how), your pace, funding, how engagements grow (with the five
 *   stages), how we count value, questions, the closing band.
 *
 * THE WORDS ARE THE LIVE PAGE'S. His copy is the live copy almost word for word; where they
 * differ the live data wins for anything that is a claim (the five stages come from JOURNEY and
 * keep their delivery labels) and his wording is used for the rest. No figure, name or claim is
 * added; no price renders (HowItWorksV2.test.tsx).
 *
 * TWO THINGS THE V2 PAGE CARRIED ARE NOT ON HIS PAGE AND ARE GONE: the rollout board under the
 * hero (the sample department map, DepartmentMap.tsx) and the positioning line under the buttons
 * (claim positioning.primary). Neither component nor claim is deleted; this page no longer
 * renders them, to match his design.
 *
 * `data-v6` marks the page root. Section backgrounds come from surfaceClasses(), the port of his
 * build.py surfaces(); HowItWorksV2.test.tsx holds the result to his dist/ class lists.
 * '/how-it-works' is in V6_PORTED_ROUTES (dark theme, motion layer via `.lp-hero`).
 */

const PLAIN = 'b-section lp-sec';
const ALT = 'b-section b-section--alt lp-sec';

export default function HowItWorksV2(): React.ReactElement {
  const [, , pace, fund, grow, value, faq] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero' },
    { className: ALT, id: 'how' },
    { className: PLAIN },
    { className: ALT },
    { className: PLAIN },
    { className: ALT },
    { className: PLAIN },
  ]);
  return (
    <>
      <SeoV2
        title="Find the ROI. Prove it. Roll it out, leader by leader."
        description={
          'The same three steps whether you choose Build, Guide or Train, and whether you go '
          + 'department by department or company-wide.'
        }
        route={HOW_ROUTE}
      />
      <div data-v6="">
        <HowHeroBand />
        <HowStepsBand />
        <HowPaceBand className={pace} />
        <HowFundBand className={fund} />
        <HowGrowBand className={grow} />
        <HowValueBand className={value} />
        <HowFaqBand className={faq} />
        <CtaV6 />
      </div>
    </>
  );
}
