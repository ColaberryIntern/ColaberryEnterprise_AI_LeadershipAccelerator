import type React from 'react';

/**
 * Aleem's inline styles, kept verbatim (kit src/pages/index.html).
 *
 * WHY INLINE AND NOT MOVED INTO A STYLESHEET. The Build Contract asks for his inline layout
 * styles to move into component CSS. On Home that would change the cascade, not just where the
 * value lives: an inline style outranks every rule in his site.css, and several of his rules
 * target the same elements. Example: the hero row carries `flex-wrap: wrap` inline, while
 * site.css `.lp-hero--stack .b-section__inner>div:nth-child(2)` sets `flex-wrap: nowrap` at
 * three classes of weight. Moved to a one-class rule, his rule would win and the row would stop
 * wrapping. Pixel parity with dist/ is the Definition of Done, so the values stay inline,
 * copied as he wrote them, and this helper turns each CSS text into a React style object.
 *
 * Deterministic: the same text always gives the same object (cached), so two renders serialize
 * identically. Custom properties (`--w: 92`) are kept as written.
 */

const cache = new Map<string, React.CSSProperties>();

function camel(prop: string): string {
  if (prop.startsWith('--')) return prop;
  return prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** `css('display: flex; gap: var(--space-3)')` -> `{ display: 'flex', gap: 'var(--space-3)' }`. */
export function css(text: string): React.CSSProperties {
  const hit = cache.get(text);
  if (hit) return hit;
  const out: Record<string, string> = {};
  for (const decl of text.split(';')) {
    const at = decl.indexOf(':');
    if (at < 0) continue;
    const prop = decl.slice(0, at).trim();
    const value = decl.slice(at + 1).trim();
    if (prop && value) out[camel(prop)] = value;
  }
  const style = out as React.CSSProperties;
  cache.set(text, style);
  return style;
}

/** Custom properties only, e.g. `cssVars({ '--w': '92' })` for Aleem's `style="--w: 92"`. */
export function cssVars(vars: Readonly<Record<`--${string}`, string>>): React.CSSProperties {
  return { ...vars } as React.CSSProperties;
}

/* Styles that repeat across bands, named once. */
export const FG = css('color: var(--fg)');
export const MUTED = css('color: var(--fg-muted)');
export const ICON_BOX = css('margin: 0');
