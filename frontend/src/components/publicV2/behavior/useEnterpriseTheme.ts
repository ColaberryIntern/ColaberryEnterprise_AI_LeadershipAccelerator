import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { shareListener } from './sharedListener';
import {
  Theme, applyTheme, currentTheme, resolveTheme, safeLocalStorage, switchTheme, syncThemeButtons,
} from './themeCore';
import { V6_PORTED_ROUTES, isV6Ported } from './v6PortedRoutes';

/** Set on <html> by the boot script in public/index.html; see the comment there. */
export const BOOT_ATTR = 'data-ce-boot';

/**
 * What <html> looked like before the public layout took it over. The admin and the portal use
 * the same `data-theme` attribute for their own themes, so leaving the public theme behind when
 * the visitor goes to /admin in the same tab would switch the admin too. On unmount the
 * attribute (and the theme-color meta) go back exactly as they were, including "absent".
 */
interface Prior {
  theme: string | null;
  meta: string | null;
}

let mounted = 0;
let prior: Prior | null = null;
/** True while the current page is not ported to v6: light only, theme buttons inert and hidden. */
let lightOnly = false;

/** Hide (or show) every theme button on the page; see v6PortedRoutes.ts. */
export function setThemeButtonsHidden(doc: Document, hidden: boolean): void {
  doc.querySelectorAll<HTMLElement>('[data-theme-toggle]').forEach((b) => { b.hidden = hidden; });
}

function onClick(e: Event): void {
  if (lightOnly) return;
  const t = e.target as Element | null;
  if (!t || typeof t.closest !== 'function' || !t.closest('[data-theme-toggle]')) return;
  const next: Theme = currentTheme(document) === 'dark' ? 'light' : 'dark';
  switchTheme(document, window, safeLocalStorage(window), next);
}

/**
 * The public site's theme (site.js "Theme"), for as long as the public layout is mounted.
 *
 * Dark is allowed only on pages already ported to v6 (`routes`, default V6_PORTED_ROUTES). On
 * any other page <html> is light whatever is saved or set on the device, the saved choice is
 * left alone (it applies again on the next ported page), and the theme buttons are hidden.
 * `routes` is a parameter only so tests can mark a route as ported.
 *
 * useLayoutEffect so the theme is on <html> before the first paint of the layout, and before
 * the first paint after a client-side navigation between a ported and a non-ported page. The
 * boot script in public/index.html covers the blank frame before React runs.
 */
export default function useEnterpriseTheme(routes: readonly string[] = V6_PORTED_ROUTES): void {
  const { pathname } = useLocation();
  const ported = isV6Ported(pathname, routes);

  useLayoutEffect(() => {
    const html = document.documentElement;
    if (mounted === 0) {
      const meta = document.querySelector('meta[name="theme-color"]');
      prior = { theme: html.getAttribute('data-theme'), meta: meta ? meta.getAttribute('content') : null };
    }
    mounted += 1;
    html.removeAttribute(BOOT_ATTR);
    const release = shareListener('ent6-theme-click', document, 'click', onClick);
    return () => {
      release();
      mounted -= 1;
      if (mounted > 0) return;
      mounted = 0;
      lightOnly = false;
      const was = prior;
      prior = null;
      if (!was) return;
      if (was.theme === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', was.theme);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && was.meta !== null) meta.setAttribute('content', was.meta);
    };
  }, []);

  // Declared after the mount effect, so the admin's prior theme is captured before this runs.
  useLayoutEffect(() => {
    lightOnly = !ported;
    applyTheme(document, ported ? resolveTheme(safeLocalStorage(window), window.matchMedia?.bind(window)) : 'light');
    setThemeButtonsHidden(document, !ported);
  }, [ported]);

  // A page can bring its own theme buttons; keep them in step after each navigation.
  useLayoutEffect(() => {
    syncThemeButtons(document, currentTheme(document));
    setThemeButtonsHidden(document, !ported);
  }, [pathname, ported]);
}
