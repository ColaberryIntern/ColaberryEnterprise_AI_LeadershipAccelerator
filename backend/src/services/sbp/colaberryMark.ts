/**
 * colaberryMark - the Colaberry Enterprise lockup, as inline SVG a generated page can carry.
 *
 * ## Why this module exists
 *
 * The three platform briefs told the runner to use "our wordmark, our type, our surface" and
 * supplied NONE of them. On 2026-12-12 an enterprise test client's product demo therefore shipped
 * a mark the runner invented: an arc glyph in the accent color beside the words
 * "Colaberry Enterprise". Ali: "it's using incorrect logos on the Colaberry Enterprise branding."
 *
 * A fabricated company mark on a client-facing page is the same category of defect as using the
 * CLIENT's logo, pointed the other way: the page claims a brand identity it does not carry. The
 * fix is not a sterner instruction. A brief that names an asset it does not provide will be
 * answered with an invention every time, because inventing is the only way to comply. So the
 * geometry travels WITH the brief, and `pageCarriesEnterpriseMark` lets the upload contract
 * refuse a page that drew its own instead.
 *
 * ## Why the geometry is duplicated from the React component
 *
 * `frontend/src/components/publicV2/EnterpriseLockup.tsx` is the lockup for the React app. This
 * module is the lockup for pages a model writes, which are plain self-contained HTML with no
 * build step, no JSX and no stylesheet to import. There is no shared artifact the two could
 * both read: one is a TSX component, the other is a string pasted into a prompt.
 *
 * Duplication without a guard is drift, so `__tests__/colaberryMark.test.ts` READS the TSX file
 * and asserts every shape below appears in it. Change one and the test names the other. That is
 * the same bargain `REQUIREMENTS_JSON_SCHEMA` strikes with `BUILD_PLAN_JSON_SCHEMA`, which is
 * checked by reference equality because it can be; here it cannot be, so it is checked by text.
 *
 * ## Source of truth, upstream of both
 *
 * Aleem's design system, `github.com/aleemcolaberry/Colaberry-Enterprise-Design-System`,
 * `assets/cb-enterprise-mark.svg`: the cherry-pair mark in berry blue `#2E6A86`, token-colorable.
 * The red-and-green cherry wordmark is Colaberry TRAINING and is wrong on an enterprise surface
 * (Ali, 2026-11-16). Aleem owns all brand designs (Ali, 2026-11-10), so nothing here invents
 * geometry: it transcribes it.
 */

/** Berry blue. The accent of every Colaberry Enterprise surface, light ground. */
export const ENTERPRISE_ACCENT = '#2E6A86';

/** The dark-ground form, from the design system's `cb-enterprise-mark-dark.svg`. */
export const ENTERPRISE_ACCENT_DARK = '#6F9DB6';

/**
 * The four shapes of the cherry-pair mark, in the lockup's own 120x120 box.
 *
 * Exported individually because the drift test asserts each one appears in the TSX, and a single
 * concatenated blob would pass that test while differing in whitespace, attribute order or
 * self-closing style - all of which the TSX writes differently from HTML.
 */
export const ENTERPRISE_MARK_SHAPES: readonly string[] = [
  'cx="34" cy="80" r="26"',
  'cx="94" cy="88" r="18"',
  'M36 55 C40 34 50 21 62 15',
  'M94 71 C92 48 78 24 62 15',
] as const;

/**
 * One shape, distinctive enough to gate on.
 *
 * A left stem curve. No other path in any Colaberry page shares it, and a runner that drew its
 * own mark cannot produce it by accident. `pageCarriesEnterpriseMark` tests for this rather than
 * for the whole SVG, because the whole SVG is reformatted by every tool that touches it while the
 * path data survives.
 */
export const ENTERPRISE_MARK_SIGNATURE = 'M36 55 C40 34 50 21 62 15';

/**
 * The mark as HTML. `currentColor` throughout, so the page's own accent token colors it and the
 * dark-ground form needs no second copy.
 */
export const ENTERPRISE_MARK_SVG = [
  '<svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" data-enterprise-mark>',
  '<circle cx="34" cy="80" r="26" fill="currentColor"/>',
  '<circle cx="94" cy="88" r="18" fill="currentColor"/>',
  '<path d="M36 55 C40 34 50 21 62 15" stroke="currentColor" stroke-width="7" stroke-linecap="round" fill="none"/>',
  '<path d="M94 71 C92 48 78 24 62 15" stroke="currentColor" stroke-width="7" stroke-linecap="round" fill="none"/>',
  '</svg>',
].join('');

/**
 * The full lockup: mark, then "Colaberry", then the ENTERPRISE tag.
 *
 * The design system's lockup rules, from the same readme: horizontal, at least 120px wide, the
 * mark at least 16px, never stretched, rotated or given effects. The brief repeats those in
 * words; this string is what makes following them the path of least resistance.
 */
export const ENTERPRISE_LOCKUP_HTML = [
  '<span class="cb-lockup">',
  ENTERPRISE_MARK_SVG,
  '<span class="cb-lockup-word">Colaberry</span>',
  '<span class="cb-lockup-tag">Enterprise</span>',
  '</span>',
].join('');

/** Minimal CSS so the lockup above renders correctly with nothing else to load. */
export const ENTERPRISE_LOCKUP_CSS = [
  '.cb-lockup{display:inline-flex;align-items:center;gap:.5rem;min-width:120px;',
  `color:${ENTERPRISE_ACCENT};font-weight:700}`,
  '.cb-lockup svg{width:22px;height:22px;flex:none}',
  '.cb-lockup-tag{font-size:.7em;font-weight:600;letter-spacing:.09em;text-transform:uppercase;',
  'border:1px solid currentColor;border-radius:3px;padding:.1em .38em}',
].join('');

/**
 * True when a page carries the real mark.
 *
 * Deliberately NOT a check that the page carries no OTHER svg: a product demo is full of drawn
 * charts and icons, and forbidding those would forbid the thing it is for. The only question a
 * machine can answer is whether OUR mark is present, and its absence from a page that claims
 * Colaberry chrome is the defect that shipped.
 */
export function pageCarriesEnterpriseMark(html: string): boolean {
  return html.includes(ENTERPRISE_MARK_SIGNATURE);
}
