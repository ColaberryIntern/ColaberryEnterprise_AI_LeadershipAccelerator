import path from 'path';
import {
  AA_GRAPHIC, AA_TEXT, ratioOf, readCss, resolveColor, resolveVarOrNull, rootVars,
  ruleBlock, round2, type Vars,
} from './testEnv/cssContrast';

/**
 * R1 of the agent-workspace redesign (2026-12-02) - the gate that keeps the second
 * design system from growing back.
 *
 * ## What happened
 *
 * Ali, on the live page at /admin/agents/:id: "it should look like it's part of this
 * platform." It did not, and the cause was measurable rather than a matter of taste.
 * `agentDetailV2.css` defined 36 `--adv2-*` tokens as literal hexes and referenced
 * ZERO tokens that the product defines, plus its own typeface fetched at runtime from
 * Google Fonts, its own dark-mode palette and its own brand mark. It was a complete
 * parallel design system living one file away from the real one.
 *
 * R1 re-pointed every token at the vendored Colaberry system that `admin-shell.css`
 * already reads. This file is what stops that decaying: a page-local token defined as
 * a raw hex fails the build, and so does a pill whose text stops being legible.
 *
 * ## Why this file exists separately from the two neighbours
 *
 * `tokenCascade.test.ts` proves WHICH FILE WINS the cascade. `actionContrast.test.ts`
 * proves whether the brand action surfaces CAN BE READ. Neither looks at a
 * page-scoped token block, because neither had reason to: `--adv2-*` is declared on
 * `.adv2-page`, not `:root`, so `rootVars` cannot see it and every root-scoped test
 * in this directory is structurally blind to it. That blindness is how 36 literal
 * hexes sat in the tree for three months inside a repo that already had two contrast
 * gates.
 *
 * ## The near-miss this file is really about
 *
 * The first draft of R1 mapped these tokens to the vendored SEMANTIC tokens, which is
 * the obvious reading of "use the platform's colours". Measuring it showed that made
 * three of the four pills LESS readable than the teal palette being replaced, two of
 * them landing under AA: ok 4.37 -> 3.95, warn 3.94 -> 3.52, bad 5.13 -> 4.28. A
 * repaint that costs legibility is not worth shipping, so each foreground steps down
 * its own ramp instead. Nothing caught that but arithmetic, which is the argument for
 * this file being arithmetic and not a snapshot.
 */

const STYLES = __dirname.replace(/[\\/]__tests__$/, '');
const SRC = path.join(STYLES, '..');
const ADV2_CSS = path.join(STYLES, 'agentDetailV2.css');

const css = readCss(ADV2_CSS);

/**
 * The platform layer, merged in the order `index.tsx` imports it, later winning -
 * global.css (which `@import`s tokens.css), then the vendored colaberry tokens, then
 * colaberry-platform-tokens.css, then brand-bridge.css. That order is the reason
 * `--font-body` resolves to Roboto and not the Segoe UI that tokens.css advertises,
 * and getting it backwards would make this file assert the wrong typeface.
 */
function platformLayer(): Vars {
  const merged: Vars = {};
  const files = [
    path.join(STYLES, 'tokens.css'),
    path.join(SRC, 'colaberry', 'tokens', 'colors.css'),
    path.join(SRC, 'colaberry', 'tokens', 'fonts.css'),
    path.join(SRC, 'colaberry', 'tokens', 'spacing.css'),
    path.join(STYLES, 'colaberry-platform-tokens.css'),
    path.join(STYLES, 'brand-bridge.css'),
  ];
  for (const f of files) {
    let text: string;
    try {
      text = readCss(f);
    } catch {
      continue;
    }
    // `:root` only. The dark palette lives behind [data-theme="dark"] and the
    // enterprise accent behind .cbv2-shell; neither applies on an admin page, and
    // folding either in would measure a surface that never renders here.
    for (const [k, v] of Object.entries(rootVars(text))) merged[k] = v;
  }
  return merged;
}

const platform = platformLayer();

/** The page's own token block, declared on `.adv2-page` rather than `:root`. */
const page = ruleBlock(css, '.adv2-page');
const adv2 = Object.fromEntries(
  Object.entries(page).filter(([k]) => k.startsWith('--adv2-'))
) as Vars;

/** Everything a `var()` in this stylesheet could legally resolve through. */
const all: Vars = { ...platform, ...adv2 };

describe('the agent workspace no longer defines a palette of its own', () => {
  it('declares its tokens on .adv2-page, and finds them (guards against this whole file silently measuring nothing)', () => {
    // If the selector or the prefix is ever renamed, every assertion below would
    // pass vacuously over an empty object. This is the canary for that.
    expect(Object.keys(adv2).length).toBeGreaterThanOrEqual(20);
  });

  it('defines NO token as a bare hex - every one is an alias, a mix, or an alpha', () => {
    const literals = Object.entries(adv2).filter(([, v]) => /^#[0-9a-f]{3,8}$/i.test(v.trim()));
    expect(literals).toEqual([]);
  });

  it('reads tokens the product actually defines, which is the whole point', () => {
    const referenced = new Set(
      [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]).filter((n) => !n.startsWith('--adv2-'))
    );
    // Before R1 this set was empty: 36 tokens, zero references to the product.
    expect(referenced.size).toBeGreaterThanOrEqual(15);
    const dangling = [...referenced].filter((n) => platform[n] === undefined).sort();
    expect(dangling).toEqual([]);
  });

  it('every var() in the file resolves to a value, so no rule silently renders unset', () => {
    const unresolved = Object.entries(adv2)
      .filter(([, v]) => v.includes('var(') && resolveVarOrNull(v, all) === null)
      .map(([k]) => k);
    expect(unresolved).toEqual([]);
  });

  it('carries no second typeface and fetches no font at runtime', () => {
    expect(css).not.toMatch(/IBM Plex/);
    expect(css).not.toMatch(/fonts\.googleapis\.com/);
    // Both resolve through brand-bridge.css, which is Roboto, not the Segoe UI
    // that tokens.css advertises earlier in the cascade.
    expect(resolveColor(adv2['--adv2-sans'], all)).toMatch(/Roboto/);
    expect(resolveColor(adv2['--adv2-mono'], all)).toMatch(/Roboto Mono/);
  });

  it('carries no dark-mode palette of its own', () => {
    // Removed in R1, and NOT re-pointed at the platform's [data-theme="dark"]:
    // that block never redefines --status-*-bg or --amber-50, so every soft pill
    // would have been a pale chip on a near-black card. If a future change fills
    // those steps in, this is the test to revisit.
    expect(css).not.toMatch(/adv2-dark/);
    expect(css).not.toMatch(/#10221D/i);
  });
});

/**
 * The accent is berry, not brand cherry, and that is load-bearing rather than taste.
 *
 *   1. Contrast. --red-500 #FB2832 is 3.85:1 on white and fails AA for text. This
 *      directory's own actionContrast.test.ts exists because Aleem reported exactly
 *      that against his design system on 9 Nov 2026.
 *   2. Collision. --adv2-trust and --adv2-bad both paint pills. Map the accent to
 *      cherry and both pills resolve to a --red-50 background, so "this is trusted"
 *      and "this failed" become the same chip.
 *
 * What settled it is what admin-shell.css actually DOES with red: all 12 of its
 * --red-* uses are icons, active-nav markers, focus rings and the stat-card accent
 * bar. Not one is text or a soft fill. So red stays furniture here too, spent on
 * exactly one thing, and accent text takes the platform's own link token.
 */
describe('the accent and the danger tone stay distinguishable', () => {
  it('does not resolve the accent and the danger tone to the same colour', () => {
    expect(resolveColor(adv2['--adv2-trust'], all)).not.toBe(resolveColor(adv2['--adv2-bad'], all));
  });

  it('does not resolve their soft backgrounds to the same colour either', () => {
    expect(resolveColor(adv2['--adv2-trust-soft'], all))
      .not.toBe(resolveColor(adv2['--adv2-bad-soft'], all));
  });

  it('spends brand cherry on exactly one thing: the active rail marker', () => {
    // Compared case-insensitively: a hex's case is a typing accident, not a value,
    // and pinning it would make this fail on a harmless edit to the ramp.
    const cherry = resolveColor('var(--red-500)', all).toUpperCase();
    expect(resolveColor(adv2['--adv2-nav-mark'], all).toUpperCase()).toBe(cherry);
    // And not on anything that carries a word.
    for (const k of ['--adv2-trust', '--adv2-ink', '--adv2-ink-2', '--adv2-ink-3']) {
      expect(resolveColor(adv2[k], all).toUpperCase()).not.toBe(cherry);
    }
  });
});

/**
 * Pill text is 13px, which is normal text, so the bar is AA_TEXT and the large-text
 * 3:1 relaxation does not apply to any of these. `before` is what the teal palette
 * R1 replaced scored on the same pair.
 */
const PILLS: readonly { name: string; fg: string; bg: string; before: number }[] = [
  { name: 'trust', fg: '--adv2-trust', bg: '--adv2-trust-soft', before: 5.44 },
  { name: 'ok', fg: '--adv2-ok', bg: '--adv2-ok-soft', before: 4.37 },
  { name: 'warn', fg: '--adv2-warn', bg: '--adv2-warn-soft', before: 3.94 },
  { name: 'bad', fg: '--adv2-bad', bg: '--adv2-bad-soft', before: 5.13 },
];

const measured = PILLS.map((p) => ({
  ...p,
  ratio: round2(ratioOf(resolveColor(adv2[p.fg], all), resolveColor(adv2[p.bg], all))),
}));

describe('every pill the page paints can be read', () => {
  it.each(measured)('$name pill clears AA for 13px text ($ratio:1)', ({ ratio }) => {
    expect(ratio).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('measures every tone the stylesheet actually paints, so none is skipped', () => {
    const painted = [...css.matchAll(/\.adv2-pill\.adv2-([a-z-]+)\s*\{/g)].map((m) => m[1]);
    const unmeasured = painted
      .filter((t) => !['neutral', 'pill-outline'].includes(t))
      .filter((t) => !PILLS.some((p) => p.name === t));
    // `info`, `violet` and `teal` were deleted in R1: a repo-wide search found them
    // in zero files, and two of them could not reach AA from any platform token.
    // If a tone is reintroduced it must arrive with a measured pair, here.
    expect(unmeasured).toEqual([]);
  });

  it('the neutral pill is legible too', () => {
    const r = ratioOf(resolveColor(adv2['--adv2-ink-2'], all), resolveColor('var(--surface-sunken)', all));
    expect(round2(r)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('R1 did not buy platform colour at the price of legibility', () => {
  it.each(measured.filter((m) => m.name !== 'trust'))(
    '$name pill is no worse than the $before:1 it replaced (now $ratio:1)',
    ({ ratio, before }) => {
      expect(ratio).toBeGreaterThanOrEqual(before);
    }
  );

  it('trust is the one tone allowed to slip, and only because it takes the platform link token', () => {
    const trust = measured.find((m) => m.name === 'trust')!;
    // 5.44 -> 5.26. Lower, comfortably above the bar, and the trade is that a link
    // on this page is now the same colour as a link everywhere else in the product.
    expect(trust.ratio).toBeGreaterThanOrEqual(AA_TEXT);
    expect(trust.ratio).toBeGreaterThan(5);
    expect(resolveColor(adv2['--adv2-trust'], all).toUpperCase()).toBe(
      resolveColor('var(--text-link)', all).toUpperCase()
    );
  });

  it('warn is derived rather than pinned, because no platform amber step is legible', () => {
    // The vendored ramp holds only --amber-500 (2.20:1 on its own tint) and
    // --amber-50; tokens.css's --amber-text reaches 3.52:1. Adding a step to a
    // shared ramp is a design-system change, so warn is mixed from the platform's
    // own two tokens instead. If an --amber-700/800 ever lands, simplify this.
    expect(adv2['--adv2-warn']).toMatch(/color-mix/);
    expect(ratioOf(resolveColor('var(--amber-text)', all), resolveColor(adv2['--adv2-warn-soft'], all)))
      .toBeLessThan(AA_TEXT);
  });
});

describe('the dark rail stays readable', () => {
  it('white text on the rail clears AA', () => {
    const r = ratioOf(resolveColor(adv2['--adv2-panel'], all), resolveColor(adv2['--adv2-nav'], all));
    expect(round2(r)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('the active marker clears the graphic bar against the rail', () => {
    // A 6px dot, not text, so AA_GRAPHIC is the right bar for it.
    const r = ratioOf(resolveColor(adv2['--adv2-nav-mark'], all), resolveColor(adv2['--adv2-nav'], all));
    expect(round2(r)).toBeGreaterThanOrEqual(AA_GRAPHIC);
  });
});

describe('the resolver measures what it claims', () => {
  it('resolves a color-mix the way a browser would', () => {
    // 50/50 black and white is the one mix whose answer needs no arithmetic to check.
    expect(resolveColor('color-mix(in srgb, #FFFFFF 50%, #000000)', {})).toBe('#808080');
  });

  it('resolves through a chain of aliases, not just one hop', () => {
    // --adv2-ok -> --green-800 -> a literal. A resolver that stopped at one hop
    // would return the token name and parseColor would throw, so this proves the
    // ratios above are real numbers and not an accident of a swallowed error.
    expect(resolveColor(adv2['--adv2-ok'], all)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('would notice if a pill pair were broken', () => {
    // The mutation these tests exist to catch: the accent mapped to brand cherry.
    expect(round2(ratioOf(resolveColor('var(--red-500)', all), '#FFFFFF'))).toBeLessThan(AA_TEXT);
  });
});
