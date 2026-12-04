import { DESIGN_TOKENS, type DesignToken } from './designTokens';

/**
 * designContrast - is this palette actually legible, computed rather than claimed.
 *
 * ## Why this is its own module
 *
 * It left `designArchetypes.ts` when that file was about to take three more rooms and cross this
 * repo's 500-line ceiling. The split is not only arithmetic: this is color MATH over the token
 * vocabulary, and the archetypes are a set of DESIGN DECISIONS. The registers need the same math
 * and have nothing to do with archetypes, which is the usual sign that a third module was missing.
 *
 * ## Why the math is here at all rather than in a comment
 *
 * A stated ratio is a number somebody made up. Every palette in this pipeline is checked against
 * these functions and fails on them, so "this palette is legible" is a claim something can refuse.
 *
 * ## What a mutation taught this module
 *
 * The weights below are load bearing and were nearly not checked. Replacing WCAG's
 * 0.2126 / 0.7152 / 0.0722 with a flat average of the three channels passed every test the
 * archetypes had, including black-on-white is 21 and white-on-white is 1, because black, white and
 * gray have equal channels and so cannot tell the two formulas apart. The tests now assert the
 * three primaries on white, which separate them. Any future edit to `luminance` must keep those
 * passing or it is changing the meaning of every legibility claim downstream.
 */

/** Relative luminance, per WCAG 2.1. */
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const channel = (i: number): number => {
    const v = parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** The contrast ratio between two hex colors. Symmetric: pair order cannot hide a failure. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** WCAG AA for body text. The bar every pair below has to clear. */
export const AA = 4.5;

/**
 * The foreground/background pairs the engine actually puts next to each other.
 *
 * Deliberately the pairs the stylesheet CREATES, not every pair that could be formed. A palette
 * checked against all 650 combinations would fail on pairs no reader ever sees, and the easiest
 * way to make that green again is to loosen the bar.
 */
export const CONTRAST_PAIRS: ReadonlyArray<[DesignToken, DesignToken]> = [
  ['ink', 'surface'],
  ['ink', 'ground'],
  ['muted', 'surface'],
  ['accent-ink', 'accent'],
  ['ok-ink', 'ok-bg'],
  ['att-ink', 'att-bg'],
  ['bad-ink', 'bad-bg'],
  ['live-ink', 'live-bg'],
  ['chart-ink', 'surface'],
  ['chart-muted', 'surface'],
];

/** One failing pair, named and measured. Empty when the whole palette clears AA. */
export interface ContrastFailure {
  pair: string;
  ratio: number;
}

/**
 * Every pair in a token map that does not clear AA.
 *
 * Returns the failures rather than a boolean so a caller can SAY which pair and by how much. A
 * guard that only knows "this palette is bad" sends the reader back to measure it by hand.
 */
export function contrastFailures(tokens: Readonly<Record<string, string>>): ContrastFailure[] {
  const out: ContrastFailure[] = [];
  for (const [fg, bg] of CONTRAST_PAIRS) {
    const a = tokens[fg];
    const b = tokens[bg];
    // A missing token is not this module's complaint to make; `missingTokens` already owns it,
    // and reporting it twice would send a reader to fix contrast on a color that is not there.
    if (!a || !b) continue;
    const ratio = contrastRatio(a, b);
    if (ratio < AA) out.push({ pair: `${fg} on ${bg}`, ratio: Math.round(ratio * 100) / 100 });
  }
  return out;
}

/** Guard: a palette states every token the engine defines, so a room is never half a room. */
export function missingTokens(tokens: Readonly<Record<string, string>>): DesignToken[] {
  return DESIGN_TOKENS.filter((t) => !tokens[t]);
}
