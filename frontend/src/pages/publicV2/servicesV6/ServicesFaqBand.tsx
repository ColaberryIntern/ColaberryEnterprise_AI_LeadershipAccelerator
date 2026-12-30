import React from 'react';
import AccordionV6 from './AccordionV6';
import type { AccordionItem } from './AccordionV6';
import { FaqArt, SectionHead } from './servicesOverviewArt';

/**
 * "Common questions." (kit src/pages/services.html, fourth section): the chooser's own three
 * questions. They are about choosing BETWEEN the services, which is why they live here and not
 * on a service page. None states a figure, a duration or a term, so none needs a registry claim.
 * Aleem's wording.
 */
export const CHOOSER_FAQS: readonly AccordionItem[] = [
  {
    q: 'Can we combine services?',
    a: 'Yes. Build a custom application while your people go through Train or Guide to automate the workflows around it.',
  },
  {
    q: 'Is Build an off-the-shelf product?',
    a: 'No. It is custom made and custom designed with your business experts, around how your company and your industry actually work.',
  },
  {
    q: 'Will Guide add another tool to our stack?',
    a: 'No. Your team builds workflows that run locally in your own environment and work with the systems you already have: your ERP, CRM, email, drives and chat.',
  },
];

export default function ServicesFaqBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Questions">
      <div className="b-section__inner">
        <SectionHead eyebrow="Questions" art={<FaqArt />}>Common questions.</SectionHead>
        <AccordionV6 items={CHOOSER_FAQS} />
      </div>
    </section>
  );
}
