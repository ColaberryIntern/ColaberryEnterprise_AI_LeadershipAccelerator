import React from 'react';
import SeoV2 from '../../components/publicV2/SeoV2';
import CtaV6 from '../../components/publicV2/v6/CtaV6';
import { surfaceClasses } from '../../components/publicV2/motion/surfaces';
import { PRICING_ROUTE } from '../../config/pricingFigures';
import PricingHeroBand from './pricingV6/PricingHeroBand';
import PricingServicesBand from './pricingV6/PricingServicesBand';
import { PricingCompareBand, PricingLadderBand } from './pricingV6/PricingLadderBand';
import PricingFundBand from './pricingV6/PricingFundBand';
import PricingLicensesBand from './pricingV6/PricingLicensesBand';
import PricingFaqBand from './pricingV6/PricingFaqBand';
import { ACCOUNT_LABEL, PRICING_LINKS } from './pricingV6/pricingV6Parts';

/**
 * PricingV2 (/pricing): Aleem's v6 Pricing page (WS2.4; kit src/pages/pricing.html), band for
 * band, in his order, on the live address:
 *   hero, Build / Guide / Train with "bring two figures", the steps after the Pilot, the link to
 *   the comparison, "watch one workflow pay for the next", the platform licenses, the questions,
 *   the closing band.
 *
 * EVERY PRICE AND PROGRAM LENGTH IS READ FROM ONE OBJECT, config/pricingFigures.ts, which holds
 * the live site's current figures (the claims registry's approved wording for /pricing). His
 * FACTS figures do not ship until Ali confirms them against the price sheet (milestone M1); on
 * the day of this port they are the same as the live ones. PricingV2.test.tsx fails on any figure
 * on the page that is not read from that object.
 *
 * WHAT LEFT THE PAGE, because his page has neither: the side-by-side table (it is on /services,
 * which his "Compare the three services" links to) and the V2 funding picture (FundingPicture,
 * deleted). The words are the live data's (v2Pricing.ts) wherever his copy is the same content.
 *
 * `data-v6` marks the page root. Section backgrounds come from surfaceClasses(), the port of his
 * build.py surfaces(), and match his dist/ class lists. '/pricing' is in V6_PORTED_ROUTES.
 */

const PLAIN = 'b-section lp-sec';
const ALT = 'b-section b-section--alt lp-sec';

/** His closing band's line on this page (the live page's own words). */
const CTA_BODY = 'Bring one process and two numbers: what it costs you today, and what you need it to return. That is how we pick the demo pilot, and how you will judge it.';

export default function PricingV2(): React.ReactElement {
  const [, services, ladder, compare, fund, licenses, faq] = surfaceClasses([
    { className: 'b-section lp-sec lp-hero' },
    { className: ALT },
    { className: PLAIN },
    { className: ALT },
    { className: PLAIN },
    { className: ALT },
    { className: PLAIN },
  ]);
  return (
    <>
      <SeoV2
        title="Build, Guide or Train: simple terms for each service"
        description={
          'Three ways to move your company to AI with Claude Code. We build you a custom '
          + 'application, we guide your team to automate your workflows, or we train your '
          + 'people. Each has one commercial shape, agreed before work starts.'
        }
        route={PRICING_ROUTE}
      />
      <div data-v6="">
        <PricingHeroBand />
        <PricingServicesBand className={services} />
        <PricingLadderBand className={ladder} />
        <PricingCompareBand className={compare} />
        <PricingFundBand className={fund} />
        <PricingLicensesBand className={licenses} />
        <PricingFaqBand className={faq} />
        <CtaV6 demoPilot={PRICING_LINKS.enquire} startTraining={PRICING_LINKS.account} secondaryLabel={ACCOUNT_LABEL} body={CTA_BODY} />
      </div>
    </>
  );
}
