/**
 * design_token_drift_scan, operation 3 of 4: typescript_ast_scan (CC-20261218-cd73).
 *
 * Finds every colour and spacing literal in one in-scope file, with its line. The approved design
 * names this operation typescript_ast_scan. The rules it has to reproduce are Mihret's L1 inventory
 * rules (L1 run log step 6), and those are lexical, line by line, so this module scans text the same
 * way rather than walking a syntax tree. That is what makes the comparison exact: at 48fb4906 it finds
 * the same 3,883 colour occurrences by file and line, and the same 3,342 spacing occurrences across
 * the same 72 values. Which ROLE a literal paints is not decided here; see decisions.ts.
 *
 * COLOUR (R0 2.3, L1 step 6)
 *   hex with 3, 4, 6 or 8 digits; rgb(), rgba(), hsl(), hsla() not containing var(; a named colour
 *   only in a colour position (a CSS declaration value in a .css file, or a quoted value of a colour
 *   key or attribute in TypeScript). A literal inside `var(--token, literal)` is a FALLBACK: it is
 *   reported on its own list (R0 3.1), never as a raw colour.
 * SPACING (R0 2.3)
 *   padding*, margin*, gap, row-gap, column-gap with px or rem in .css files; the same keys in a
 *   TypeScript object with a bare number (px) or a quoted string of px/rem values. CSS written inside
 *   a TypeScript string is not counted, as in L1.
 * NOT SCANNED: the bridge's :root block (lines 19-84), which is contract.
 */
import { NAMED_COLOURS, ROOT_FONT_SIZE_PX } from '../rules/signedRules';
import { normaliseFunction, normaliseHex } from './colourMath';

export interface ColourOccurrence {
  readonly file: string; readonly line: number; readonly raw: string; readonly value: string;
  /** 0-based index among occurrences of the same value on the same line. */
  readonly nth: number;
}
export interface FallbackOccurrence { readonly file: string; readonly line: number; readonly token: string; readonly value: string }
export interface SpacingOccurrence { readonly file: string; readonly line: number; readonly raw: string; readonly px: number }
export interface FileScan {
  readonly colours: ColourOccurrence[]; readonly fallbacks: FallbackOccurrence[]; readonly spacing: SpacingOccurrence[];
  /** var(--name) reads, by name, for the D9 legacy line. */
  readonly varReads: Map<string, number>;
}

const HEX = /(?<![\w&#])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const COLOUR_FN = /\b(rgba?|hsla?)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
const FALLBACK = /var\(\s*(--[\w-]+)\s*,([^()]*(?:\([^()]*\))?[^()]*)\)/g;
const COLOUR_KEY = '(?:color|background|background-color|backgroundColor|fill|stroke|border-color|borderColor|border|outline|outline-color|outlineColor|bg|stop-color|stopColor)';
const NAMES = Object.keys(NAMED_COLOURS).join('|');
const NAMED_IN_CSS = new RegExp(`(?<![\\w-])${COLOUR_KEY}\\s*:\\s*[^;{}]*?(?<![\\w-])(${NAMES})(?![\\w-])`, 'g');
const NAMED_IN_TS = new RegExp(`(?<![\\w-])${COLOUR_KEY}\\s*[:=]\\s*\\{?\\s*['"](${NAMES})(?![\\w-])`, 'g');
const SPACING_CSS = /(?<![\w-])(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?\s*:\s*([^;{}"'`]*)|(?<![\w-])(?:gap|row-gap|column-gap)\s*:\s*([^;{}"'`]*)/g;
const SPACING_TS = /(?<![\w-])(?:padding|margin)(?:Top|Right|Bottom|Left|Inline|Block|X|Y)?(?:Start|End)?\s*:\s*(-?\d*\.?\d+(?![\w.%])|'[^']*'|"[^"]*")|(?<![\w-])(?:gap|rowGap|columnGap)\s*:\s*(-?\d*\.?\d+(?![\w.%])|'[^']*'|"[^"]*")/g;
const UNIT_VALUE = /(?<![\w.-])(-?\d*\.?\d+)(px|rem)(?![\w-])/g;

const isContractLine = (file: string, line: number): boolean => file === 'frontend/src/styles/brand-bridge.css' && line >= 19 && line <= 84;
const round2 = (n: number): number => Math.round(n * 100) / 100;

function coloursOnLine(text: string, isCss: boolean): Array<{ raw: string; value: string; col: number }> {
  const found: Array<{ raw: string; value: string; col: number }> = [];
  const masked = text.replace(FALLBACK, (m) => ' '.repeat(m.length));
  for (const m of masked.matchAll(HEX)) found.push({ raw: m[0], value: normaliseHex(m[0]), col: m.index ?? 0 });
  for (const m of masked.matchAll(COLOUR_FN)) if (!/var\(/.test(m[0])) found.push({ raw: m[0], value: normaliseFunction(m[0]), col: m.index ?? 0 });
  for (const m of masked.matchAll(isCss ? NAMED_IN_CSS : NAMED_IN_TS)) {
    found.push({ raw: m[1], value: NAMED_COLOURS[m[1]], col: (m.index ?? 0) + m[0].length - m[1].length });
  }
  return found.sort((a, b) => a.col - b.col);
}

function fallbacksOnLine(text: string): Array<{ token: string; value: string }> {
  const out: Array<{ token: string; value: string }> = [];
  for (const m of text.matchAll(FALLBACK)) {
    const body = m[2];
    for (const h of body.matchAll(HEX)) out.push({ token: m[1], value: normaliseHex(h[0]) });
    for (const f of body.matchAll(COLOUR_FN)) out.push({ token: m[1], value: normaliseFunction(f[0]) });
  }
  return out;
}

function spacingOnLine(text: string, isCss: boolean): Array<{ raw: string; px: number }> {
  const out: Array<{ raw: string; px: number }> = [];
  const units = (s: string): void => {
    for (const u of s.matchAll(UNIT_VALUE)) out.push({ raw: u[0], px: round2(Number(u[1]) * (u[2] === 'rem' ? ROOT_FONT_SIZE_PX : 1)) });
  };
  if (isCss) { for (const m of text.matchAll(SPACING_CSS)) units(m[1] ?? m[2] ?? ''); return out; }
  for (const m of text.matchAll(SPACING_TS)) {
    const v = m[1] ?? m[2] ?? '';
    if (/^['"]/.test(v)) units(v.slice(1, -1)); else out.push({ raw: v, px: round2(Number(v)) });
  }
  return out;
}

/** Scan one file's text. Pure. */
export function scanFile(file: string, text: string): FileScan {
  const isCss = file.endsWith('.css');
  const scan: FileScan = { colours: [], fallbacks: [], spacing: [], varReads: new Map() };
  text.split(/\r?\n/).forEach((lineText, i) => {
    const line = i + 1;
    if (isContractLine(file, line)) return;
    const seenOnLine = new Map<string, number>();
    for (const c of coloursOnLine(lineText, isCss)) {
      const nth = seenOnLine.get(c.value) ?? 0;
      seenOnLine.set(c.value, nth + 1);
      scan.colours.push({ file, line, raw: c.raw, value: c.value, nth });
    }
    for (const f of fallbacksOnLine(lineText)) scan.fallbacks.push({ file, line, ...f });
    for (const s of spacingOnLine(lineText, isCss)) scan.spacing.push({ file, line, ...s });
    for (const v of lineText.matchAll(/var\(\s*(--[\w-]+)/g)) scan.varReads.set(v[1], (scan.varReads.get(v[1]) ?? 0) + 1);
  });
  return scan;
}
