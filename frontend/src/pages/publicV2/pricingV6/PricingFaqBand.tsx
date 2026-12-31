import React from 'react';
import { PRICING_FAQ } from '../../../config/v2Pricing';
import AccordionV6 from '../servicesV6/AccordionV6';
import type { AccordionItem } from '../servicesV6/AccordionV6';
import { FaqArt } from '../servicesV6/servicesOverviewArt';
import { HowHead } from '../howItWorksV6/howV6Parts';
import { Figures } from './pricingV6Parts';

/**
 * "Before you ask." (kit src/pages/pricing.html, seventh section): his drawing and accordion with
 * the live PRICING_FAQ, the same ten questions he lists. The answers are the live answers (his
 * certification answer is a shorter wording of the live one); the Pilot answer's figure is
 * marked from config like every other figure on the page.
 */

const ITEMS: readonly AccordionItem[] = PRICING_FAQ.map((f) => ({ q: f.q, a: <Figures text={f.a} /> }));

export default function PricingFaqBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Questions">
      <div className="b-section__inner">
        <HowHead eyebrow="Before you ask" title="The questions people actually have." side={<FaqArt />} gap={12} />
        <AccordionV6 items={ITEMS} />
      </div>
    </section>
  );
}
