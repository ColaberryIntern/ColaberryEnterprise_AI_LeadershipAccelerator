import React from 'react';
import { ChromeLink } from '../../../components/publicV2/chrome/chromeParts';
import { css } from '../homeV6/homeV6Css';
import AccordionV6 from '../servicesV6/AccordionV6';
import type { AccordionItem } from '../servicesV6/AccordionV6';
import { FaqArt, SectionHead } from '../servicesV6/servicesOverviewArt';
import { HOW_LINKS } from './howV6Parts';

/**
 * "Before you ask." (kit src/pages/how-it-works.html, seventh section): the five questions and
 * the line that sends the reader to the published records. The questions are the live page's;
 * the answers are Aleem's slightly fuller wording of the live answers. None states a figure, a
 * duration, a price or a term.
 */
export const HOW_FAQS: readonly AccordionItem[] = [
  {
    q: 'What exactly is a demo pilot?',
    a: 'For Build, a presentation of how your finished application will look and work, made from a short AI interview about one of your processes. For Guide, the same interview plans your team’s first projects. Either way, you see the plan before you commit.',
  },
  {
    q: 'Department by department, or company-wide?',
    a: 'Either. Most start with the department where the return is clearest. If leadership is aligned, every leader can start after the pilot. The method is the same.',
  },
  {
    q: 'Do we have to wait for ROI before going bigger?',
    a: 'No. If you like how we work after the Pilot, you can start a larger partnership right away: a full system, an application, or a whole department.',
  },
  {
    q: 'Can the savings pay for the next build?',
    a: 'Yes, if you choose. You decide how much of the value each workflow returns goes toward the next build. Zero is fine.',
  },
  {
    q: 'Who owns the data?',
    a: 'You do. Guide runs entirely inside your environment, and Build is designed with your data boundaries and approval rules from day one.',
  },
];

const S = {
  proof: css('margin: var(--space-8) 0 0; color: var(--fg-muted); max-width: 760px'),
};

export default function HowFaqBand({ className }: { readonly className: string }): React.ReactElement {
  return (
    <section className={className} aria-label="Questions">
      <div className="b-section__inner">
        <SectionHead eyebrow="Questions" art={<FaqArt />}>Before you ask.</SectionHead>
        <AccordionV6 items={HOW_FAQS} />
        <p style={S.proof}>Proof is the stage everything else rests on, and it is the one you can test before you buy anything. <ChromeLink href={HOW_LINKS.proof}>See the published records</ChromeLink>.</p>
      </div>
    </section>
  );
}
