/**
 * Which public pages may show the dark theme (WS1.3 follow-up).
 *
 * The v6 chrome (header, footer, back to top) supports light and dark, but every page BODY is
 * still the V2 design until its own ticket ports it (Releases 2 and 3). A V2 body under a dark
 * theme is unreadable (light cards on dark, dark-on-dark headings). So dark applies only on the
 * routes listed here; everywhere else <html> is light, the saved choice (ce-theme) is kept but
 * not applied, and the theme buttons are hidden so nobody switches to a theme they cannot see.
 *
 * ADD A ROUTE HERE WHEN ITS PAGE BODY IS PORTED TO V6. Exact pathnames, or patterns with
 * `:param` segments (e.g. '/stories/:slug'); a trailing slash is ignored.
 *   '/'  Home, Aleem's v6 Home (WS1.6)
 *   '/services' and '/services/build', '/services/guide', '/services/train'  Services (WS2.1).
 *        The three live slugs are listed one by one, NOT as '/services/:slug': any other slug
 *        renders the app's 404 page (a V2-era body), which must stay light. ServicesV2.test.tsx
 *        fails if a slug in SERVICE_PAGES is missing here.
 *   '/how-it-works'  How it works (WS2.2)
 *   '/platform'  Platform (WS2.3)
 *   '/pricing'  Pricing (WS2.4)
 *   '/free-workspace'  Free workspace, with the workspace preview folded in (WS2.6). NOT '/try':
 *        that is the real workspace (ManagementPreviewPage), outside the public layout.
 *   '/demo-pilot'  Book a demo pilot, the form (WS2.7). Its two after-send views (`?intake=` and
 *        the signed-in "already sent") keep their V2 bodies inside a data-theme="light" section.
 *        /contact and /lab only redirect here, so they are not listed.
 *   '/book'  The book, Trust Before Intelligence, with the 3D book (WS2.8).
 *
 * ONE SOURCE OF TRUTH: public/index.html's pre-paint script carries a copy of this list
 * (`var R=[...]`), and scripts/enterpriseV6/buildGovChrome.js reads it for /government/.
 * themeV6Gate.test.tsx fails if the copy in index.html differs from this array.
 */
export const V6_PORTED_ROUTES: readonly string[] = [
  '/',
  '/services',
  '/services/build',
  '/services/guide',
  '/services/train',
  '/how-it-works',
  '/platform',
  '/pricing',
  '/free-workspace',
  '/demo-pilot',
  '/book',
];

function trimSlash(p: string): string {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** One route against one pathname: exact, or `:param` matching exactly one non-empty segment. */
export function routeMatches(route: string, pathname: string): boolean {
  const r = trimSlash(route).split('/');
  const p = trimSlash(pathname).split('/');
  if (r.length !== p.length) return false;
  return r.every((seg, i) => (seg.startsWith(':') ? p[i] !== '' : seg === p[i]));
}

/** True when the page at `pathname` has been ported to v6 and may show the dark theme. */
export function isV6Ported(pathname: string, routes: readonly string[] = V6_PORTED_ROUTES): boolean {
  return routes.some((r) => routeMatches(r, pathname));
}
