/**
 * Every link on Aleem's Home, rewritten from his flat file names to the live addresses
 * (kit docs/AGENT_BRIEF.md section 3; Build Contract "Live address to React page").
 *
 * Where the live Home already sent a call to action somewhere, that destination is kept:
 *   - "See how Build/Guide/Train works" (his services.html#build ...) go to the live service
 *     pages /services/:slug, as the live Home's service cards did. /services has no #build,
 *     #guide or #train anchors until WS2 ports that page.
 *   - "Compare the three" (his services.html and services.html#compare) go to /services, the
 *     live Home's "Compare the three in detail" and hero button destination.
 *   - The closing band's "Start training" (his try.html) goes to /try, as ClosingCtaV5 did.
 *     /try is the product workspace (ManagementPreviewPage) and is not touched here.
 *   - "Book a demo pilot" goes to /demo-pilot, the live hero, closing band and HEADER_CTA.
 * linkIntegrity.test.tsx walks the rendered Home and fails on any href that matches no route.
 */
export const HOME_LINKS = {
  demoPilot: '/demo-pilot',
  services: '/services',
  servicesCompare: '/services',
  build: '/services/build',
  guide: '/services/guide',
  train: '/services/train',
  howItWorks: '/how-it-works',
  pricing: '/pricing',
  book: '/book',
  platform: '/platform',
  proof: '/proof',
  startTraining: '/try',
} as const;

/** Aleem's image paths (assets/img/...) as served by this app (frontend/public/site-v6/img). */
export const HOME_IMG = {
  bookFront: '/site-v6/img/book-front.webp',
  bookBack: '/site-v6/img/book-back.webp',
  bookSpine: '/site-v6/img/book-spine.webp',
} as const;
