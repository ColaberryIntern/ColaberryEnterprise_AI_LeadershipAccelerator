import { readySegments } from '../../../config/v2Segments';

/**
 * The v6 site chrome as data: the header bar, the phone sheet's extra links, and the footer.
 * Copy and order are Aleem's (kit tools/components.py, NAV, MORE and FOOTER); his flat file
 * names are rewritten to the live paths (kit docs/AGENT_BRIEF.md section 3).
 */

export type NavKey = 'services' | 'platform' | 'who' | 'proof' | 'pricing';
export type MenuKey = 'services' | 'who' | 'proof';

export interface NavItem {
  readonly label: string;
  readonly to: string;
  readonly key: NavKey;
  /** Sprite id; the same icon on the bar and in the phone sheet (RULES 4.5). */
  readonly icon: string;
  /** The one line under the label in the phone sheet. */
  readonly blurb: string;
  /** Opens a wide menu on hover and focus. */
  readonly menu?: MenuKey;
}

/**
 * THE BAR HOLDS FIVE PLACES AND NO MORE (RULES 4.5). Every other page lives inside a menu:
 * How it works, the demo pilot and the company workspace under Services; the four audiences and
 * Government under Who it's for; the book under Proof. A new page goes into a menu, never
 * onto the bar. Checked against the route table in linkIntegrity.test.tsx and held to the
 * government page's copy of the bar by governmentHeaderParity.test.ts.
 */
export const V2_NAV: readonly NavItem[] = [
  { label: 'Services', to: '/services', key: 'services', icon: 'i-layers', blurb: 'Build, Guide, Train and how we work', menu: 'services' },
  { label: 'Platform', to: '/platform', key: 'platform', icon: 'i-dash', blurb: 'Every department\u2019s AI work in one place' },
  { label: 'Who it\u2019s for', to: '/enterprise', key: 'who', icon: 'i-team', blurb: 'Enterprise, education, workforce, government', menu: 'who' },
  { label: 'Proof', to: '/proof', key: 'proof', icon: 'i-shield', blurb: 'Published case studies and the book', menu: 'proof' },
  { label: 'Pricing', to: '/pricing', key: 'pricing', icon: 'i-tag', blurb: 'What each service costs' },
];

/** Pages that live inside a menu, listed under the five rows in the phone sheet. */
export const NAV_MORE: readonly { readonly label: string; readonly to: string; readonly icon: string }[] = [
  { label: 'How it works', to: '/how-it-works', icon: 'i-route' },
  { label: 'Government', to: '/government/', icon: 'i-bank' },
  { label: 'The book', to: '/book', icon: 'i-book' },
  { label: 'Company workspace', to: '/free-workspace', icon: 'i-dash' },
];

/** The portal is not redesigned; the bar and the sheet link out to it. */
export const PORTAL_LOGIN = '/portal/login';
/**
 * The header's own button (bar, stuck bar and phone sheet), as it was a literal in the V2 header.
 * NOT named PRIMARY_CTA: that name belongs to config/primaryCta.ts alone, and a second constant
 * with the same name meaning something else is the collision primaryCtaContract.test.ts blocks.
 */
export const HEADER_CTA = { label: 'Book a demo pilot', to: '/demo-pilot' } as const;

/*
   Which bar item lights up (aria-current="page"). A page that lives inside a menu lights up
   its parent, as Aleem's build does: how-it-works -> Services, government -> Who it's for,
   book -> Proof, free-workspace and try -> Platform.
*/
const CURRENT: readonly [NavKey, readonly string[]][] = [
  ['services', ['/services', '/how-it-works']],
  ['platform', ['/platform', '/free-workspace', '/try']],
  ['who', ['/enterprise', '/higher-education', '/workforce', '/ecosystem', '/government']],
  ['proof', ['/proof', '/stories', '/book']],
  ['pricing', ['/pricing']],
];

export function currentNavKey(pathname: string): NavKey | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  const hit = CURRENT.find(([, roots]) => roots.some((r) => path === r || path.startsWith(`${r}/`)));
  return hit ? hit[0] : null;
}

export interface FooterGroup {
  readonly heading: string;
  readonly links: readonly { readonly label: string; readonly to: string }[];
}

/**
 * Footer columns. No Terms link: no terms page exists, and a link to a policy nobody has
 * written implies a document that is not there. Proof links the records index, never one
 * record, because a single record can be unpublished (consentAndSeo.test.tsx).
 */
export const FOOTER_GROUPS: readonly FooterGroup[] = [
  {
    heading: 'Services',
    links: [
      { label: 'All services', to: '/services' },
      { label: 'Build', to: '/services/build' },
      { label: 'Guide', to: '/services/guide' },
      { label: 'Train', to: '/services/train' },
    ],
  },
  {
    heading: 'Platform',
    links: [
      { label: 'Platform', to: '/platform' },
      { label: 'Free workspace', to: '/free-workspace' },
      { label: 'Pricing', to: '/pricing' },
    ],
  },
  {
    heading: 'Proof',
    links: [
      { label: 'Case studies', to: '/proof' },
      { label: 'Trust Before Intelligence', to: '/book' },
      { label: 'Government', to: '/government/' },
    ],
  },
  {
    /* GENERATED from readySegments(), the same source App.tsx maps to routes, so a link here
       cannot point at a page that is not mounted. */
    heading: 'Who it is for',
    links: readySegments().map((s) => ({ label: s.name, to: `/${s.slug}` })),
  },
  {
    heading: 'Company',
    links: [
      { label: 'Book a demo pilot', to: '/demo-pilot' },
      { label: 'What we collect', to: '/privacy' },
    ],
  },
];
