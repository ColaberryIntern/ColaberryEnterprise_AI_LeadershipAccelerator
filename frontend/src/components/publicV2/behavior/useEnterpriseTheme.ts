import { useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { shareListener } from './sharedListener';
import {
  Theme, applyTheme, currentTheme, resolveTheme, safeLocalStorage, switchTheme, syncThemeButtons,
} from './themeCore';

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

function onClick(e: Event): void {
  const t = e.target as Element | null;
  if (!t || typeof t.closest !== 'function' || !t.closest('[data-theme-toggle]')) return;
  const next: Theme = currentTheme(document) === 'dark' ? 'light' : 'dark';
  switchTheme(document, window, safeLocalStorage(window), next);
}

/**
 * The public site's theme (site.js "Theme"), for as long as the public layout is mounted.
 *
 * useLayoutEffect so the theme is on <html> before the first paint of the layout: on a hard
 * reload with dark saved, the first frame React paints is already dark. The boot script in
 * public/index.html covers the blank frame before React runs.
 */
export default function useEnterpriseTheme(): void {
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    const html = document.documentElement;
    if (mounted === 0) {
      const meta = document.querySelector('meta[name="theme-color"]');
      prior = { theme: html.getAttribute('data-theme'), meta: meta ? meta.getAttribute('content') : null };
    }
    mounted += 1;
    applyTheme(document, resolveTheme(safeLocalStorage(window), window.matchMedia?.bind(window)));
    html.removeAttribute(BOOT_ATTR);
    const release = shareListener('ent6-theme-click', document, 'click', onClick);
    return () => {
      release();
      mounted -= 1;
      if (mounted > 0) return;
      mounted = 0;
      const was = prior;
      prior = null;
      if (!was) return;
      if (was.theme === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', was.theme);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && was.meta !== null) meta.setAttribute('content', was.meta);
    };
  }, []);

  // A page can bring its own theme buttons; keep their aria-pressed in step after each navigation.
  useEffect(() => {
    syncThemeButtons(document, currentTheme(document));
  }, [pathname]);
}
