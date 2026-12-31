/**
 * v2Pricing.ts -- the pricing page.
 *
 * Every figure here is already in the claims registry as VERIFIED against a live
 * probe of enterprise.colaberry.ai/pricing (2026-08-07), so this page renders
 * them through `<Claim>` rather than retyping them. That matters: if a price
 * changes, it changes in the registry and every surface follows, instead of one
 * page quietly disagreeing with another -- which is exactly how the retired
 * $4,500 offer survived on a landing page for a month after it was withdrawn.
 *
 * ROUTE SCOPING IS WHY THIS PAGE EXISTS AT ALL
 * `pricing.individual.monthly`, `pricing.team` and `pricing.department` are
 * approved ONLY for '/pricing'. They cannot render on the homepage or on the
 * free-workspace page even if someone adds them. This page declares that route,
 * so it is the one surface where the full ladder is publishable.
 */

import type { IconName } from '../components/publicV2/Icon';
import { LADDER_UNPRICED } from './claimsRegistry';
import { GUIDE_COHORT_LENGTH, PRICING_FIGURES, TIER_CLAIMS } from './pricingFigures';

export interface PricingTier {
  readonly key: string;
  readonly badge: string;
  readonly name: string;
  /** Registry key for the headline figure. Never a hardcoded number. */
  readonly priceClaim: string;
  /** Registry key for a secondary figure, where one is approved for this route. */
  readonly secondaryClaim?: string;
  readonly unit?: string;
  readonly blurb: string;
  readonly includes: readonly string[];
  readonly ctaLabel: string;
  readonly ctaRoute: string;
  readonly icon: IconName;
  /** The tier we recommend starting on. Exactly one. */
  readonly featured?: boolean;
  /**
   * Each tier carries its own accent, as the previous site did. One accent
   * across three cards made them read as a list; three accents make them read
   * as three choices, which is what the page is asking the reader to make.
   */
  readonly accent: 'green' | 'cherry' | 'blue';
}

export const PRICING_TIERS: readonly PricingTier[] = [
  {
    key: 'free',
    badge: 'Start here',
    name: 'Start free',
    priceClaim: TIER_CLAIMS.start,
    unit: 'for the whole platform',
    blurb:
      'Explore the whole platform yourself, with both the learner experience and your own ' +
      'management dashboard, and invite your team free to test it.',
    includes: [
      'A dual account: the learner experience plus your own management dashboard',
      'Your organization view, opening on sample data until your team fills it',
      'Readiness, builder XP and evidence tracked per person as they join',
      'Free test invites, so your employees can try it before anyone pays',
    ],
    ctaLabel: 'Create a free account',
    ctaRoute: '/try',
    icon: 'spark',
    accent: 'green',
    featured: true,
  },
  {
    key: 'individual',
    badge: 'Activate a license',
    name: 'One license',
    priceClaim: TIER_CLAIMS.individual,
    unit: 'per person, per month, billed annually',
    blurb:
      'Full platform access for one person, from first login through to certification ' +
      'preparation. The single paid step, taken only when you are ready.',
    includes: [
      'Self-paced learning paths, on your own schedule',
      'Certification preparation, aligned to the official architect domains',
      'A real, deployed project of your own rather than a toy problem',
      'Weekly live events and office hours',
    ],
    ctaLabel: 'Start free first',
    ctaRoute: '/try',
    icon: 'ladder',
    accent: 'cherry',
  },
  {
    key: 'team',
    badge: 'Activate licenses',
    name: 'Team and department',
    priceClaim: TIER_CLAIMS.team,
    secondaryClaim: TIER_CLAIMS.department,
    unit: 'per seat, per year, with volume pricing as you scale',
    blurb:
      'Annual seats for your organization, reassignable as people move, plus the management ' +
      'dashboard across everyone you develop.',
    includes: [
      'Annual seats, reassignable across your organization',
      'Volume pricing that drops as you scale',
      'One management dashboard for readiness, adoption and evidence',
      'A company-scoped view of who is progressing and who is stuck',
    ],
    ctaLabel: 'Talk to an architect',
    ctaRoute: '/contact',
    icon: 'people',
    accent: 'blue',
  },
];

/**
 * THE THREE SERVICES -- Build, Guide, Train.
 *
 * Modeled on `docs/enterprise-site-v4/index.html`, the design Ali named as the
 * model for site updates. v4 reframes the page from "here is a license ladder"
 * to "here are three services, one commercial shape each", with a single entry
 * offer in front of them: the demo pilot.
 *
 * NO FIGURES HERE, AND THAT IS THE POINT. Each service carries the *shape* of
 * its commercial terms, never a number. The license ladder below still renders
 * its figures through the claims registry, because `/pricing` is the one route
 * where `pricing.team` and `pricing.department` are publishable and removing
 * that surface would take governed, approved prices off the site entirely.
 *
 * The five engagements in `v2Services.ts` are NOT replaced by these three. They
 * are the delivery catalogue; these are the three ways a buyer commercially
 * engages. See the PR description for the mapping and the open question.
 */
export interface ServiceShape {
  readonly key: string;
  readonly badge: string;
  /** The verb, rendered large. */
  readonly verb: string;
  /** The promise, one sentence. */
  readonly promise: string;
  readonly blurb: string;
  /** The commercial shape. A shape, never a figure. */
  readonly termsLabel: string;
  readonly terms: string;
  /**
   * The one public figure, Build only (Ali, 2026-12-13: "Pilot price only"). Rendered on
   * Home and /pricing; the Services pages leave it out, since they were to stay as they are.
   */
  readonly pilotPrice?: string;
  readonly includes: readonly string[];
  readonly ctaLabel: string;
  readonly ctaRoute: string;
  readonly icon: IconName;
  readonly featured?: boolean;
  readonly accent: 'green' | 'cherry' | 'blue';
}

export const SERVICE_SHAPES: readonly ServiceShape[] = [
  {
    key: 'build',
    badge: 'Custom application',
    verb: 'Build',
    promise: 'A custom application, designed for your business.',
    blurb:
      'We work with your business experts, the people who know how your industry actually ' +
      'runs, to design and build an application around the way you work.',
    // 2026-12-13 (Ali: "Pilot price only"): Build starts with the paid Pilot, the one
    // price on the site, read through the claims registry (via PRICING_FIGURES) so it can never drift.
    termsLabel: 'Starts with a Pilot',
    terms: 'A Pilot first, then a monthly plan that grows with you',
    pilotPrice: PRICING_FIGURES.pilot,
    includes: [
      'Custom made and custom designed, not a template',
      'Designed with your own business experts',
      'A demo pilot before you commit, then a Pilot that builds it for real',
      'Built by Colaberry architects, with governance and audit logging',
      // 2026-12-11 (website #3): say what the monthly fee is for. Source: the pilot
      // continuation model, "a predictable fee to keep building and running".
      'The monthly fee keeps your application running and keeps us building on it',
    ],
    ctaLabel: 'Book a demo pilot',
    ctaRoute: '/demo-pilot',
    icon: 'blocks',
    accent: 'blue',
  },
  {
    key: 'guide',
    badge: 'Cohort',
    verb: 'Guide',
    promise: 'Your team automates your workflows. We guide every step.',
    blurb:
      'No new tool to log into. Your people build workflows that run locally, in your own ' +
      'environment, against the systems you already have.',
    termsLabel: 'Cohort',
    terms: `A ${GUIDE_COHORT_LENGTH} cohort, training and guided building together`,
    includes: [
      'Built locally, in your environment and current systems',
      'Claude Code training for your builders',
      'Weekly scrum, a project manager and a mentor',
      'Answers where your team already works, in Slack or Teams',
      'Project tracking for every build, confirmed from commits',
      // 2026-12-11 (website #4): a Guide pilot is a plan for their team, not an app we
      // build. Source: the Guide intake step, a required 7-minute AI interview (GUIDE_TOPICS).
      'Starts with a short AI interview that plans your team’s first projects',
    ],
    ctaLabel: 'Book a demo pilot',
    ctaRoute: '/demo-pilot',
    icon: 'compass',
    accent: 'cherry',
    featured: true,
  },
  {
    key: 'train',
    badge: 'Training',
    verb: 'Train',
    promise: 'Turn your people into Forward Deployed Engineers.',
    blurb:
      'Your team learns by building: a 12-week course, live sessions every week, and a ' +
      'community of other builders. An assigned FDE keeps it pointed at your own work.',
    termsLabel: 'Training',
    terms: 'An FDE assigned to your account',
    includes: [
      'One Forward Deployed Engineer accountable for your team',
      'The 12-week FDE course, building from week one',
      'Weekly live sessions, with recordings when someone misses one',
      'A community of other learners',
    ],
    ctaLabel: 'Create a free account',
    ctaRoute: '/try',
    icon: 'ladder',
    accent: 'green',
  },
];

/**
 * The side-by-side. Eight rows, taken from v4.
 *
 * Column order matches SERVICE_SHAPES so the table and the cards above it can
 * never drift apart; a test asserts the lengths agree.
 */
export interface CompareRow {
  readonly label: string;
  readonly build: string;
  readonly guide: string;
  readonly train: string;
}

export const COMPARE_ROWS: readonly CompareRow[] = [
  {
    label: 'What gets built',
    build: 'A custom application, designed for your business',
    guide: 'Workflows that automate your processes',
    train: 'Your team’s skills, applied to your work',
  },
  {
    label: 'Who does the building',
    build: 'Colaberry architects, with your experts',
    guide: 'Your team, guided by us',
    train: 'Your team, as they learn',
  },
  {
    label: 'Where it lives',
    build: 'Your own application',
    guide: 'Locally, in your environment and current systems',
    train: 'Wherever your team applies it',
  },
  {
    label: 'Starts with',
    build: 'A demo pilot',
    guide: 'A demo pilot: an AI interview that plans your team’s first projects',
    train: 'A free account',
  },
  {
    label: 'Finding ROI in your processes',
    build: 'With your business experts',
    guide: 'With your team',
    train: 'Your FDE points the way',
  },
  {
    label: 'Training in Claude Code',
    build: 'Optional',
    guide: 'Included',
    train: 'The core of it',
  },
  {
    label: 'Your main contact',
    build: 'Colaberry architects',
    guide: 'A project manager and a mentor',
    train: 'Your assigned FDE',
  },
  {
    label: 'Value measured',
    build: '💰 Every workflow we build',
    guide: '💰 Every workflow your team builds',
    train: '🎓 Skills and projects',
  },
  {
    label: 'Can value fund the next step?',
    build: '🌱 Yes, if you choose',
    guide: '🌱 Yes, if you choose',
    train: 'Not applicable',
  },
  {
    label: 'Commercial terms',
    build: 'A Pilot first, then a monthly plan that grows with you',
    guide: `A ${GUIDE_COHORT_LENGTH} cohort`,
    train: 'An assigned FDE',
  },
];

/**
 * Engagements are deliberately absent from the ladder above.
 * `pricing.services` is VERIFIED as "scoped on a call" by decision of 2026-08-07,
 * so putting a number beside them would contradict the registry.
 */
export const SERVICES_PRICING_NOTE =
  'Consulting engagements are scoped with a person who can qualify the work, rather than ' +
  'anchored on a number before anyone has seen your systems.';

/**
 * Inside Build: the steps after the Pilot (Ali, 2026-12-13). Only the Pilot carries a
 * public price; every other step reads LADDER_UNPRICED. Nobody has to climb in order:
 * a buyer with a budget can skip ahead after the Pilot.
 */
export interface LadderStep {
  readonly key: string;
  readonly name: string;
  readonly price: string;
  readonly rightWhen: string;
}

export const BUILD_LADDER: readonly LadderStep[] = [
  { key: 'pilot', name: 'Pilot', price: PRICING_FIGURES.pilot,
    rightWhen: 'you want to see how we work, on one real workflow.' },
  { key: 'deploy', name: 'Deploy', price: LADDER_UNPRICED,
    rightWhen: 'the Pilot showed it is worth running for real.' },
  { key: 'system', name: 'System Build', price: LADDER_UNPRICED,
    rightWhen: 'several workflows depend on each other.' },
  { key: 'application', name: 'Application Build', price: LADDER_UNPRICED,
    rightWhen: 'a business function needs its own software.' },
  { key: 'department', name: 'Department', price: LADDER_UNPRICED,
    rightWhen: 'you want a whole department moved to AI.' },
];

export interface PricingFaq {
  readonly q: string;
  readonly a: string;
}

export const PRICING_FAQ: readonly PricingFaq[] = [
  {
    q: 'What does the Pilot cost?',
    a:
      `The Pilot is ${PRICING_FIGURES.pilotInline}. It builds one workflow ` +
      'so we can both see how we work together.',
  },
  {
    q: 'Do we have to wait for ROI before going bigger?',
    a:
      'No. If you like how we work after the Pilot, you can start a larger partnership right ' +
      'away: a full system, an application, or a whole department.',
  },
  {
    q: 'Do you take a share of the savings?',
    a:
      'No. You pay the plan. Any value you set aside for the next build is your budget, not a ' +
      'fee to us.',
  },
  {
    q: 'What exactly is a demo pilot?',
    a:
      'For Build, a presentation of how your finished application will look and work, made ' +
      'from a short AI interview about one of your processes. For Guide, the same interview ' +
      'plans your team’s first projects. Either way, you see the plan before you commit.',
  },
  {
    q: 'Department by department, or company-wide?',
    a:
      'Either. Most start with the department where the return is clearest. If leadership is ' +
      'aligned, every leader can start after the pilot. The method is the same.',
  },
  {
    q: 'Is Build an off-the-shelf product?',
    a:
      'No. It is custom made and custom designed with your business experts, around how your ' +
      'company and your industry actually work.',
  },
  {
    q: 'Will Guide add another tool to our stack?',
    a:
      'No. Your team builds workflows that run locally in your own environment and work with ' +
      'the systems you already have: your ERP, CRM, email, drives and chat.',
  },
  {
    q: 'Can we combine services?',
    a:
      'Yes. Build a custom application while your people go through Train or Guide to ' +
      'automate the workflows around it.',
  },
  {
    q: 'Who owns the data?',
    a:
      'You do. Guide runs entirely inside your environment, and Build is designed with your ' +
      'data boundaries and approval rules from day one.',
  },
  {
    /**
     * Kept from the previous page deliberately. v4 has no equivalent question,
     * but this is the certification disclaimer the whole site commits to making
     * on every surface, and dropping it to match a count would be a regression.
     */
    q: 'Is the certification issued by Colaberry?',
    a:
      'No. We prepare people for it and the credential is issued by the certifying body. We ' +
      'are deliberate about that distinction on every page.',
  },
];
