/**
 * The public site's light and dark theme, ported from Aleem's kit (src/js/site.js "Theme" and
 * the head script of every built page). Pure apart from the elements and storage it is handed.
 *
 * - First visit follows the device setting (prefers-color-scheme).
 * - A choice made with the theme button is saved under Aleem's own key, `ce-theme`, and wins
 *   from then on. The admin and portal keep their own keys (`te-theme` and others); this module
 *   never reads or writes them.
 * - Storage can throw (private mode, blocked cookies). Then the theme follows the device and
 *   lasts for this page only, as in site.js.
 */

export type Theme = 'light' | 'dark';

/** Aleem's storage key (site.js `localStorage.setItem('ce-theme', ...)`). */
export const PUBLIC_THEME_KEY = 'ce-theme';

/** The browser bar colors site.js writes into <meta name="theme-color">. */
export const THEME_COLOR: Record<Theme, string> = { light: '#f8f8f7', dark: '#0f0f0f' };

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
type MatchMedia = (query: string) => { matches: boolean };

/** The saved choice, or null when there is none or storage is blocked. */
export function readSavedTheme(storage: Storage | null): Theme | null {
  try {
    const v = storage?.getItem(PUBLIC_THEME_KEY) ?? null;
    return v === 'dark' || v === 'light' ? v : null;
  } catch {
    return null;
  }
}

/** The device setting; light when it cannot be read. */
export function systemTheme(matchMedia: MatchMedia | undefined): Theme {
  try {
    return matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveTheme(storage: Storage | null, matchMedia: MatchMedia | undefined): Theme {
  return readSavedTheme(storage) ?? systemTheme(matchMedia);
}

/** Save the choice. Returns false when storage refused it (the theme still applies). */
export function saveTheme(storage: Storage | null, theme: Theme): boolean {
  try {
    if (!storage) return false;
    storage.setItem(PUBLIC_THEME_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

/** site.js setTheme(): data-theme on <html>, aria-pressed on every theme button, the bar color. */
export function applyTheme(doc: Document, theme: Theme): void {
  doc.documentElement.setAttribute('data-theme', theme);
  syncThemeButtons(doc, theme);
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
}

export function syncThemeButtons(doc: Document, theme: Theme): void {
  doc.querySelectorAll('[data-theme-toggle]').forEach((b) => b.setAttribute('aria-pressed', String(theme === 'dark')));
}

export function currentTheme(doc: Document): Theme {
  return doc.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function prefersReducedMotion(win: Window): boolean {
  try {
    return typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => unknown };

/**
 * site.js switchTheme(): the whole page cross-fades where the browser supports view
 * transitions, and switches at once elsewhere or with reduced motion.
 */
export function switchTheme(doc: Document, win: Window, storage: Storage | null, theme: Theme): void {
  const set = (): void => { applyTheme(doc, theme); saveTheme(storage, theme); };
  const vt = doc as ViewTransitionDoc;
  if (!prefersReducedMotion(win) && typeof vt.startViewTransition === 'function') {
    try { vt.startViewTransition(set); return; } catch { /* fall through to an instant switch */ }
  }
  set();
}

/** Safe access to localStorage, which itself can throw on access in some privacy modes. */
export function safeLocalStorage(win: Window): Storage | null {
  try { return win.localStorage; } catch { return null; }
}
