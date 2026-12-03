import fs from 'fs';
import path from 'path';

/**
 * The admin nav rail's CSS contract (2026-12-03).
 *
 * Reads the stylesheet that actually governs. `.admin-sidebar` is declared twice in this
 * product: once in global.css at 240px and again in admin-shell.css at 248px, and
 * admin-shell.css loads second, so global.css's width has been dead for a long time. A rail
 * written against the 240px block would have changed nothing on screen while every check
 * passed, so these tests assert against admin-shell.css by name.
 *
 * Three things are pinned, each because getting it wrong fails quietly rather than loudly:
 *
 *  1. The width variable always carries a fallback. An undefined custom property renders as
 *     UNSET, not as the old value, so a bare `var(--admin-nav-w)` would collapse the sidebar
 *     to zero width on any page missing the `.admin-shell` class.
 *  2. The 56px rail is confined to the desktop media query. Below 992px the sidebar is an
 *     off-canvas drawer; a 56px drawer would be a bug nobody would see until a phone.
 *  3. The glyph keeps enough contrast to be the only label a railed link has.
 */
const CSS = fs.readFileSync(path.join(__dirname, '..', 'admin-shell.css'), 'utf8');

/** Index range of the `@media (min-width: 992px)` block, by brace matching. */
function desktopBlockRange(): [number, number] {
  const at = CSS.indexOf('@media (min-width: 992px)');
  expect(at).toBeGreaterThan(-1);
  const open = CSS.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < CSS.length; i += 1) {
    if (CSS[i] === '{') depth += 1;
    else if (CSS[i] === '}') {
      depth -= 1;
      if (depth === 0) return [open, i];
    }
  }
  throw new Error('unbalanced braces in admin-shell.css');
}

function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (hi + 0.05) / (lo + 0.05);
}
/** Flatten a white-at-alpha ink onto an opaque background, the way the browser composites it. */
function whiteOver(alpha: number, bgHex: string): string {
  return [0, 2, 4]
    .map((i) => parseInt(bgHex.slice(i, i + 2), 16))
    .map((c) => Math.round(alpha * 255 + (1 - alpha) * c))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
}

describe('the nav width is driven by one variable, with a fallback', () => {
  it('sizes the sidebar from the variable and never leaves it unset', () => {
    expect(CSS).toMatch(/\.admin-sidebar\s*\{[^}]*width:\s*var\(--admin-nav-w,\s*248px\)/);
  });

  it('offsets the content from the same variable, so the two cannot disagree', () => {
    expect(CSS).toMatch(/\.admin-content\s*\{[^}]*margin-left:\s*var\(--admin-nav-w,\s*248px\)/);
  });

  it('declares the expanded width unconditionally on the shell', () => {
    expect(CSS).toMatch(/\.admin-shell\s*\{\s*--admin-nav-w:\s*248px;\s*\}/);
  });
});

describe('the rail is desktop only', () => {
  it('declares the 56px rail width exactly once', () => {
    expect(CSS.match(/--admin-nav-w:\s*56px/g)).toHaveLength(1);
  });

  it('declares it inside the min-width 992px block, never outside it', () => {
    const [open, close] = desktopBlockRange();
    const at = CSS.indexOf('--admin-nav-w: 56px');
    expect(at).toBeGreaterThan(open);
    expect(at).toBeLessThan(close);
  });

  /** Proves the brace matcher is really bounding something, not returning the whole file. */
  it('the range check could fail: the expanded width sits outside that block', () => {
    const [open, close] = desktopBlockRange();
    const at = CSS.indexOf('.admin-shell { --admin-nav-w: 248px; }');
    expect(at).toBeGreaterThan(-1);
    expect(at > open && at < close).toBe(false);
  });

  it('hides the rail toggle below 992px, where the hamburger owns the job', () => {
    expect(CSS).toMatch(/@media \(max-width: 991\.98px\) \{[^}]*\.admin-rail-toggle \{ display: none; \}/);
  });
});

describe('a railed glyph stays legible as the only label', () => {
  const bg = /\.admin-sidebar\s*\{[^}]*linear-gradient\(180deg,\s*#([0-9a-fA-F]{6})/.exec(CSS)?.[1];
  const linkInk = /\.admin-nav-link\s*\{[^}]*color:\s*rgba\(255,\s*255,\s*255,\s*([0-9.]+)\)/.exec(CSS)?.[1];

  it('reads the real sidebar background and link ink out of the stylesheet', () => {
    expect(bg).toBeDefined();
    expect(linkInk).toBeDefined();
  });

  it('restores the glyph to full opacity when railed', () => {
    expect(CSS).toMatch(/\.admin-sidebar--rail \.admin-nav-ricon \{[^}]*opacity: 1/);
  });

  it('clears 4.5:1 at full opacity', () => {
    const ink = whiteOver(parseFloat(linkInk!), bg!);
    expect(ratio(ink, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  /**
   * The inherited 0.8 glyph opacity the expanded sidebar uses still passes, but only just,
   * and this is the comparison that justifies overriding it. If someone dims the rail glyph
   * back down, the test above goes red rather than the page quietly getting harder to read.
   */
  it('is meaningfully better than the dimmed glyph it overrides', () => {
    const full = ratio(whiteOver(parseFloat(linkInk!), bg!), bg!);
    const dimmed = ratio(whiteOver(parseFloat(linkInk!) * 0.8, bg!), bg!);
    expect(full).toBeGreaterThan(dimmed);
    expect(dimmed).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the railed search control is not inheriting the expanded layout', () => {
  /**
   * The expanded search pins its magnifier absolutely inside the input and sets
   * `pointer-events: none`. Inherited by the rail's button, that would place the glyph outside
   * the button and make it unclickable, which is invisible to every automated check.
   */
  it('undoes the absolute positioning and the pointer-events block', () => {
    const rule = /\.admin-nav-search--rail i \{([^}]*)\}/.exec(CSS)?.[1];
    expect(rule).toBeDefined();
    expect(rule).toMatch(/position: static/);
    expect(rule).toMatch(/pointer-events: auto/);
  });
});
