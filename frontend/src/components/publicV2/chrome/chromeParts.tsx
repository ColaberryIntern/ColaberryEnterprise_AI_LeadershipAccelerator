import React from 'react';
import { Link } from 'react-router-dom';

/**
 * Small pieces shared by the v6 header and footer (Aleem's kit, src/partials/header.html and
 * footer.html). Class names are kept exactly: they are the contract with his CSS
 * (frontend/src/styles/enterpriseV6) and with the motion layer.
 */

/**
 * Paths served as static files beside the app rather than by the router. A <Link> to one
 * would be handled by react-router, match no <Route>, and render the app's 404 for a page
 * that exists on disk, so these must stay plain anchors (a full page load).
 */
const STATIC_PATHS: readonly string[] = ['/government'];

/** Same-origin app route that react-router should handle on the client. */
export function isRouterHref(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  const path = href.split(/[?#]/)[0].replace(/\/$/, '');
  return !STATIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

export type ChromeLinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  readonly href: string;
  readonly 'data-nav'?: string;
};

/**
 * An internal link that navigates on the client (react-router keeps cmd/ctrl/shift-click and
 * middle-click as browser behavior), or a plain anchor for static pages and other origins.
 */
export function ChromeLink({ href, children, ...rest }: ChromeLinkProps): React.ReactElement {
  if (isRouterHref(href)) {
    return (
      <Link to={href} {...rest}>
        {children}
      </Link>
    );
  }
  // href last, as <Link> renders it, so both kinds of link serialize alike.
  return (
    <a {...rest} href={href}>
      {children}
    </a>
  );
}

/** An icon from the sprite (EnterpriseSprite.tsx), like Aleem's `ic(name, cls)`. */
export function Ic({ name, cls = 'b-icon' }: { readonly name: string; readonly cls?: string }): React.ReactElement {
  return (
    <svg className={cls} aria-hidden="true">
      <use href={`#${name}`} />
    </svg>
  );
}

/**
 * The Colaberry Enterprise lockup (RULES 13): the Colaberry wordmark, "Enterprise" on the same
 * baseline, and the curve under it. The colors come from CSS (--bi, --bs on .b-brand), light
 * and dark. Sized by one variable, --bh. Wrap it in `.b-lockup.b-brand`.
 */
export function BrandMarks(): React.ReactElement {
  return (
    <>
      <svg className="b-brand__word" viewBox="0 0 300 82" aria-hidden="true">
        <use href="#cb-word" />
      </svg>
      <svg className="b-brand__ent" viewBox="0 0 182.6 82" aria-hidden="true">
        <use className="b-brand__tx" href="#cb-ent" />
        <path className="b-brand__sw" pathLength={1} d="M2.7 76.3C50.2 68.8 123.2 68.8 179.8 74.3" />
      </svg>
    </>
  );
}

/** The home link with the lockup, used by the header and the footer. */
export function BrandLink(): React.ReactElement {
  return (
    <ChromeLink className="b-lockup b-brand" href="/" aria-label="Colaberry Enterprise, home">
      <BrandMarks />
    </ChromeLink>
  );
}

/** The theme switch glyph: a moon in light, a sun in dark (CSS follows html[data-theme]). */
export function SunMoon(): React.ReactElement {
  return (
    <span className="lp-sunmoon" aria-hidden="true">
      <Ic name="i-theme" />
      <Ic name="i-sun" />
    </span>
  );
}
