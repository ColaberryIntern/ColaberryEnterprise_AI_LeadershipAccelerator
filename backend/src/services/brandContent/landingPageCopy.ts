import type { LandingPageContentShape } from '../../schemas/landingPageContentSchema';
import profile from './seedData/brand_profile.json';

/**
 * The first version of the brand's landing page (BE7.2, BCE-28). The seed script writes it once as a draft; after that the
 * page is edited in the landing page builder and this file is only the starting point.
 *
 * SOURCES. The one line, the method and the two offers are the brand profile's own words. The business door is the AI
 * interview, not a booked meeting (Ali, 2026-12-11). No client, result or number is claimed, because none is cleared.
 */
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
const step = (key: string) => {
  const s = profile.positioning.method_steps.find((m) => m.key === key);
  if (!s) throw new Error(`brand_profile.json has no method step "${key}"`);
  return { label: s.label, detail: s.text };
};

export const LANDING_PAGE_COPY: LandingPageContentShape = {
  title: 'Split the Work: agents do the volume, people keep the decisions',
  description: profile.positioning.one_line,
  socialImage: { src: '/brand/split-the-work/share.png', alt: 'Split the Work. Agents do the volume, people keep the decisions.' },
  footerNote: 'Split the Work, by Colaberry',
  sections: [
    {
      type: 'hero', tone: 'default', eyebrow: 'Split the Work',
      headline: 'Give the work to agents. Keep the decisions.', headlineAccent: 'Keep the decisions.',
      subhead: profile.positioning.one_line,
      cta: { label: 'Map one of my processes', href: '/demo-pilot' },
      image: { src: '/brand/split-the-work/split.svg', alt: 'One workflow split in two: an AI agent reads, sorts and drafts, and a person checks and approves.' },
    },
    {
      type: 'bullets', tone: 'subtle', variant: 'steps', eyebrow: 'The method', heading: 'Four steps, one workflow at a time',
      items: [step('map'), step('split'), step('rebuild'), step('redeploy')],
    },
    {
      type: 'text', tone: 'default', eyebrow: 'Watch a build', heading: 'One problem, built live, every Monday',
      paragraphs: ['I take one everyday problem and build the fix with an AI agent while you watch. You see what the agent does, what stays with a person, and what went wrong on the way.'],
      kicker: 'Next session: {{monday_session}}',
      watch: { label: 'Watch the latest clip' },
    },
    {
      type: 'doors', tone: 'subtle', eyebrow: 'Two ways in', heading: 'Learn it, or have it built',
      doors: [
        { who: 'For you', title: 'Learn to build this', body: 'Join the Monday session and follow along on your own computer.', cta: { label: 'Join the Monday session', href: '/monday-build' } },
        { who: 'For your company', title: 'Have us build it', body: 'Tell us about one process, then talk to our AI for 10 minutes. Our first meeting starts with options for your pilot.', cta: { label: 'Start the AI interview', href: '/demo-pilot' } },
      ],
    },
    {
      type: 'text', tone: 'default', eyebrow: 'Who is behind this', heading: 'I’m Ali, from Colaberry',
      paragraphs: [
        `For individuals, Colaberry Training: ${lowerFirst(profile.offers.colaberry_training.one_line)} Learners build something real, as in the Monday session.`,
        `For companies, Colaberry Enterprise: ${lowerFirst(profile.offers.colaberry_enterprise.one_line)} Your own people run the new workflow, and we show them how.`,
      ],
    },
  ],
};
