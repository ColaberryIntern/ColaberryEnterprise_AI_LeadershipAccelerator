/**
 * Every link on Aleem's Services pages (kit src/pages/services*.html), rewritten from his flat
 * file names to the live addresses (kit docs/AGENT_BRIEF.md section 3; Build Contract "Live
 * address to React page"). Where the live Services pages already sent a call to action
 * somewhere, that destination is kept:
 *
 *   - "See how Build/Guide/Train works" (his services.html#build ...) go to the live service
 *     pages /services/:slug, as the live service cards did. His anchors point back at the card
 *     itself, which on a page with live detail pages would be a link to where you already are.
 *   - "Compare all three side by side" (his services.html#compare) goes to /services: a router
 *     link does not scroll to a hash, and the live "Compare all three" went there.
 *   - The detail pages' own buttons come from the live data (v2ServicePages.ts: ctaRoute,
 *     secondaryRoute, contrast actions), never from his JSON.
 *   - The closing band's "Start training" goes to /try, as ClosingCtaV5 and Home do.
 *
 * linkIntegrity.test.tsx walks every rendered Services page and fails on an href that matches
 * no route.
 */
export const SERVICES_LINKS = {
  home: '/',
  services: '/services',
  compare: '/services',
  demoPilot: '/demo-pilot',
  startTraining: '/try',
} as const;

/** The live detail page of one service. */
export function serviceHref(slug: string): string {
  return `/services/${slug}`;
}

/** Aleem's sprite icon for each service (his `icon` field: i-build, i-guide, i-cap). */
export const SERVICE_ICON: Readonly<Record<string, string>> = {
  build: 'i-build',
  guide: 'i-guide',
  train: 'i-cap',
};
