import fs from 'fs';
import path from 'path';

/**
 * Contract tests for the back control and the unconfirmed-permissions notice.
 *
 * Two rules this file exists to keep:
 *
 * 1. **Read admin-shell.css BY NAME.** `.admin-sidebar` is declared in
 *    global.css too (240px, navy). This file loads second and wins, so
 *    global.css's values have been dead for a long time and anything reasoned
 *    from them would be wrong on screen while every check passed.
 *
 * 2. **Extract the colours; never retype them here.** The first draft of these
 *    checks hardcoded the alphas, so washing the notice text out in the CSS
 *    left them all green. A check that cannot see the value it checks is
 *    decoration.
 */
const CSS = fs.readFileSync(
  path.join(__dirname, '..', 'admin-shell.css'),
  'utf8',
);

const SIDEBAR: RGB = [0x20, 0x1a, 0x1b]; // the real sidebar background
type RGB = [number, number, number];

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: RGB, b: RGB) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const composite = (fg: RGB, alpha: number, bg: RGB): RGB =>
  fg.map((c, i) => Math.round(c * alpha + bg[i] * (1 - alpha))) as RGB;

const escapeSelector = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function ruleBody(selector: string): string | null {
  const re = new RegExp(`(?:^|[}\\n])\\s*${escapeSelector(selector)}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'm');
  const m = CSS.match(re);
  return m ? m[1] : null;
}

function declaration(body: string | null, name: string): string | null {
  if (!body) return null;
  const m = body.match(new RegExp(`(?:^|;|\\n)\\s*${escapeSelector(name)}\\s*:\\s*([^;]+)`));
  return m ? m[1].trim() : null;
}

function parseColor(value: string | null): { rgb: RGB; alpha: number } | null {
  if (!value) return null;
  const h = value.match(/^#([0-9a-f]{6})$/i);
  if (h) {
    return { rgb: [1, 3, 5].map((i) => parseInt(h[1].slice(i - 1, i + 1), 16)) as RGB, alpha: 1 };
  }
  const r = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i);
  if (r) return { rgb: [+r[1], +r[2], +r[3]], alpha: r[4] === undefined ? 1 : +r[4] };
  return null;
}

const panelOf = (selector: string): RGB => {
  const bg = parseColor(declaration(ruleBody(selector), 'background'));
  return bg ? composite(bg.rgb, bg.alpha, SIDEBAR) : SIDEBAR;
};

const inkOn = (selector: string, panel: RGB): RGB | null => {
  const c = parseColor(declaration(ruleBody(selector), 'color'));
  return c ? composite(c.rgb, c.alpha, panel) : null;
};

describe('the measuring instruments work', () => {
  it('computes known contrast ratios correctly', () => {
    expect(Math.round(contrast([255, 255, 255], [0, 0, 0]))).toBe(21);
    expect(contrast(SIDEBAR, SIDEBAR)).toBeCloseTo(1, 6);
  });

  it('can actually read a rule out of the stylesheet', () => {
    const body = ruleBody('.admin-back-btn');
    expect(body).not.toBeNull();
    expect(parseColor(declaration(body, 'color'))).not.toBeNull();
    expect(declaration(body, 'no-such-property')).toBeNull();
  });
});

describe('the back control', () => {
  it('is declared', () => {
    expect(ruleBody('.admin-back-btn')).not.toBeNull();
  });

  it('styles its disabled state, since it is disabled rather than hidden', () => {
    expect(ruleBody('.admin-back-btn:disabled')).not.toBeNull();
  });

  it('is reachable by keyboard', () => {
    expect(ruleBody('.admin-back-btn:focus-visible')).not.toBeNull();
  });

  it('meets AA against the real sidebar background', () => {
    const ink = inkOn('.admin-back-btn', SIDEBAR);
    expect(ink).not.toBeNull();
    expect(contrast(ink as RGB, SIDEBAR)).toBeGreaterThanOrEqual(4.5);
  });

  it('is NOT confined to desktop: the mobile drawer needs it too', () => {
    const at = CSS.search(/(?:^|\n)\.admin-back-btn\s*\{/);
    expect(at).toBeGreaterThan(-1);
    expect(enclosingMedia(at)).toEqual([]);
  });
});

describe('the unconfirmed-permissions notice', () => {
  it('is declared, with a retry control and a railed glyph', () => {
    expect(ruleBody('.admin-nav-fallback')).not.toBeNull();
    expect(ruleBody('.admin-nav-fallback__retry')).not.toBeNull();
    expect(ruleBody('.admin-nav-fallback__glyph')).not.toBeNull();
  });

  it('keeps its text legible on its own tinted panel', () => {
    const panel = panelOf('.admin-nav-fallback');
    const ink = inkOn('.admin-nav-fallback__text', panel);
    expect(ink).not.toBeNull();
    expect(contrast(ink as RGB, panel)).toBeGreaterThanOrEqual(4.5);
  });

  it('holds the railed glyph to text contrast, because it IS the whole message', () => {
    const panel = panelOf('.admin-nav-fallback__glyph');
    const ink = inkOn('.admin-nav-fallback__glyph', panel);
    expect(ink).not.toBeNull();
    expect(contrast(ink as RGB, panel)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the retry label legible', () => {
    const panel = panelOf('.admin-nav-fallback__retry');
    const ink = inkOn('.admin-nav-fallback__retry', panel);
    expect(ink).not.toBeNull();
    expect(contrast(ink as RGB, panel)).toBeGreaterThanOrEqual(4.5);
  });
});

/** Every @media block, brace-matched, so we can ask which one encloses an offset. */
function mediaBlocks(): Array<{ query: string; start: number; end: number }> {
  const out: Array<{ query: string; start: number; end: number }> = [];
  const re = /@media([^{]*)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(CSS))) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < CSS.length && depth > 0) {
      if (CSS[i] === '{') depth++;
      else if (CSS[i] === '}') depth--;
      i++;
    }
    out.push({ query: m[1].trim(), start: m.index, end: i });
  }
  return out;
}

const enclosingMedia = (offset: number) =>
  mediaBlocks().filter((b) => offset > b.start && offset < b.end).map((b) => b.query);

describe('desktop-only rules stay desktop-only', () => {
  it('finds the media blocks at all', () => {
    expect(mediaBlocks().length).toBeGreaterThan(0);
  });

  it('keeps the 56px rail width inside the desktop query', () => {
    // Below 992px the sidebar is a full-width off-canvas drawer. A 56px drawer
    // would be a defect nobody sees until they open it on a phone.
    const at = CSS.indexOf('--admin-nav-w: 56px');
    expect(at).toBeGreaterThan(-1);
    expect(enclosingMedia(at).some((q) => q.includes('min-width: 992px'))).toBe(true);
  });

  it('leaves the 248px default unconditional', () => {
    const at = CSS.indexOf('.admin-shell { --admin-nav-w: 248px; }');
    expect(at).toBeGreaterThan(-1);
    expect(enclosingMedia(at)).toEqual([]);
  });

  it('keeps the railed notice layout inside the desktop query', () => {
    const at = CSS.indexOf('.admin-nav-fallback--rail {');
    expect(at).toBeGreaterThan(-1);
    expect(enclosingMedia(at).some((q) => q.includes('min-width: 992px'))).toBe(true);
  });
});
