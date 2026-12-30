/**
 * Gets the public site's web fonts ready before React's first paint (WS1.5).
 *
 * WHY: every web font on the public pages is `font-display: swap`, and nothing asked for the
 * files until React had rendered text that used them. So the first frame painted in the
 * fallback faces and, 30 to 50 ms later, each family swapped in and nudged the text: CLS 0.0043
 * on / and 0.0019 on /services at 1440 px, 0.029 on / at 390 px (Roboto Mono is wider than
 * Consolas, so the hero eyebrow wrapped to a second line and pushed the h1 down 19 px).
 * Aleem's dist measures 0 because his <head> preloads the fonts. The React build's font URLs
 * are content-hashed, so they cannot be written into public/index.html; this does it at runtime.
 *
 * THREE STEPS, each added because the one before was measured not to be enough:
 *  1. <link rel=preload> for each file. Importing a .woff2 from JS gives the same hashed URL
 *     css-loader gives the @font-face url(), so the browser fetches each file once.
 *     Alone: files in memory 270 ms before the first paint, CLS still 0.0138 at 390 px,
 *     because a downloaded file only becomes a usable face once a style asks for it.
 *  2. document.fonts.load() for each face, so it is decoded as soon as its bytes arrive.
 *     Alone: still racy (CLS 0 on some runs, 0.0138 on others) whenever React painted first.
 *  3. index.tsx waits for step 2 before the first render, for at most PUBLIC_FONT_WAIT_MS.
 *     This is font-display: fallback's short block period, applied once per page load.
 *
 * SCOPE: public/index.html is shared with the admin, portal and client apps. Those paths
 * (NON_PUBLIC_PREFIXES) get no links, no loads and no wait: they render exactly as before.
 * The list is a deny list on purpose: a public landing page missing from it would lose the
 * preload and get back a fraction of a pixel of shift, while an app path missing from it costs
 * one wasted download of about 130 KB (cached after the first visit) and at most the wait cap.
 *
 * FAILURE MODES: a font that fails or is slower than the cap leaves the page as it was before
 * the fix (fallback face, then swap); the wait never rejects and never exceeds the cap, so it
 * cannot keep the page from rendering. Not handled: a stylesheet that declares the faces
 * arriving after this runs (fonts.load then finds no face and resolves at once; no harm).
 */
import roboto400 from '../../styles/enterpriseV6/fonts/Roboto-Latin-400.woff2';
import roboto500 from '../../styles/enterpriseV6/fonts/Roboto-Latin-500.woff2';
import roboto700 from '../../styles/enterpriseV6/fonts/Roboto-Latin-700.woff2';
import spaceGrotesk from './fonts/SpaceGrotesk-var.woff2';
import robotoMono from '../../fonts/roboto-mono-latin.woff2';

/**
 * The files the public chrome and the V2 page bodies paint above the fold with: v6 Roboto
 * (header, footer, body copy) at all three weights, the V2 display face, and the V2 mono face
 * (hero eyebrow and labels). Drop the last two when the V2 bodies are gone (Release 3).
 */
export const PUBLIC_FONT_URLS: readonly string[] = [roboto400, roboto500, roboto700, spaceGrotesk, robotoMono];

/** The same faces as CSS font shorthands, for document.fonts.load(). Keep in step with the list above. */
export const PUBLIC_FONT_FACES: readonly string[] = [
  '400 1em "Roboto ent6"', '500 1em "Roboto ent6"', '700 1em "Roboto ent6"',
  '700 1em "Space Grotesk V2"', '500 1em "Roboto Mono"',
];

/** The longest the first render waits for the fonts. Same order as font-display: fallback's block period. */
export const PUBLIC_FONT_WAIT_MS = 200;

/** Path prefixes of the apps that share public/index.html but never render the public shell. */
export const NON_PUBLIC_PREFIXES: readonly string[] = ['/admin', '/portal', '/join', '/client', '/ai-project', '/referrals'];

/** True when `pathname` belongs to the admin, portal or client apps rather than the public site. */
export function isNonPublicPath(pathname: string): boolean {
  return NON_PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export interface PublicFontPreload {
  /** How many preload links were added (0 on app paths, and on a repeat call). */
  links: number;
  /** Settles when every face has loaded or failed; never rejects. Null on app paths. */
  ready: Promise<void> | null;
}

function warnFontFailure(face: string, e: unknown): void {
  console.warn(JSON.stringify({ level: 'warn', service: 'frontend', event: 'public_font_preload_failed', outcome: 'failure', error_class: 'FontLoadError', context: { face, message: String(e) } }));
}

/**
 * Steps 1 and 2 above: one `<link rel="preload" as="font" crossorigin>` per file in `doc.head`
 * (a URL already preloaded is skipped, so a repeat call adds nothing) and `doc.fonts.load()`
 * for each face. Does nothing on an app path.
 */
export function preloadPublicFonts(doc: Document, pathname: string, urls: readonly string[] = PUBLIC_FONT_URLS, faces: readonly string[] = PUBLIC_FONT_FACES): PublicFontPreload {
  if (isNonPublicPath(pathname)) return { links: 0, ready: null };
  const have = new Set(Array.from(doc.querySelectorAll('link[rel="preload"][as="font"]')).map((l) => l.getAttribute('href')));
  let links = 0;
  for (const href of urls) {
    if (!href || have.has(href)) continue;
    const link = doc.createElement('link');
    // Attributes rather than IDL properties, so the selector above finds these links again in
    // every engine (jsdom does not reflect link.as).
    link.setAttribute('rel', 'preload');
    link.setAttribute('as', 'font');
    link.setAttribute('type', 'font/woff2');
    // Fonts are always fetched in CORS mode; without crossorigin the preload is not reused.
    link.setAttribute('crossorigin', 'anonymous');
    link.setAttribute('href', href);
    doc.head.appendChild(link);
    have.add(href);
    links += 1;
  }
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts || typeof fonts.load !== 'function') return { links, ready: Promise.resolve() };
  // A face that fails falls back to the next family in the stack, as it would without this.
  const loads = faces.map((face) => fonts.load(face).then(() => undefined, (e: unknown) => warnFontFailure(face, e)));
  return { links, ready: Promise.all(loads).then(() => undefined) };
}

/** Step 3: resolves when `ready` settles or after `capMs`, whichever is first. Never rejects. */
export function waitAtMost(ready: Promise<void>, capMs: number, setTimer: (fn: () => void, ms: number) => unknown = setTimeout): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimer(() => resolve(), capMs);
    ready.then(() => resolve(), () => resolve());
  });
}
