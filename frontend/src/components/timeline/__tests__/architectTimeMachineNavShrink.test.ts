import { AM_CSS } from '../architectTimeMachineStyles';

/**
 * Swati Raman, 2026-12-12 (Basecamp 10598007674): on the Architect Time Machine card the row of
 * step tabs was squashed to about half its height and the stage panel painted over the labels, so
 * the stage names could not be read.
 *
 * The cause is a flex deficit, not a styling slip. In the runtime workspace the card renders into
 * `.rt-mid--reader` - a column flex container with `overflow:hidden`, inside `.rt`, which is
 * `position:fixed;inset:0` and therefore cannot scroll. Inside it `.am-ws` is a column flex
 * container holding two children: `.am-nav` and `.am-stage`. `.am-stage` declares a hard
 * `min-height` floor, so when the window is shorter than nav + floor the whole deficit lands on
 * `.am-nav`, which shrinks below its content and clips its own labels while the stage's top edge
 * rises over them. Measured in a real browser at a 1280x480 viewport: the nav collapsed to 20px
 * against 54px of content and all eight labels were covered.
 *
 * The contract, therefore: as long as `.am-ws` lays its children out as a column AND `.am-stage`
 * floors its height, `.am-nav` MUST refuse to shrink. jsdom resolves no layout, so the stylesheet
 * source is the contract here, as in campusDmDockStacking.test.ts.
 */
type Decls = Record<string, string>;

/**
 * Every top-level rule, selector and declarations, walked with brace counting rather than a flat
 * regex: AM_CSS nests rules inside `@media` blocks, and a flat `sel{decls}` match desynchronizes
 * on the first one and then silently misses later top-level rules (`.am-ws` among them).
 */
function topLevelRules(source: string): Array<{ selector: string; body: string }> {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');  // a comment glues itself to the next selector
  const out: Array<{ selector: string; body: string }> = [];
  let depth = 0;
  let selStart = 0;
  let selector = '';
  let bodyStart = 0;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      depth += 1;
      if (depth === 1) { selector = css.slice(selStart, i).trim(); bodyStart = i + 1; }
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) { out.push({ selector, body: css.slice(bodyStart, i) }); selStart = i + 1; }
    }
  }
  return out;
}

/** The declarations of one top-level rule, by exact selector. */
function declarationsFor(css: string, selector: string): Decls {
  for (const r of topLevelRules(css)) {
    if (r.selector !== selector) continue;
    const out: Decls = {};
    r.body.split(';').forEach((d) => {
      const i = d.indexOf(':');
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    });
    return out;
  }
  return {};
}

describe('Architect Time Machine: the stage nav never absorbs a flex deficit', () => {
  const ws = declarationsFor(AM_CSS, '.am-ws');
  const nav = declarationsFor(AM_CSS, '.am-nav');
  const stage = declarationsFor(AM_CSS, '.am-stage');

  it('still has the three rules this contract is about', () => {
    expect(Object.keys(ws).length).toBeGreaterThan(0);
    expect(Object.keys(nav).length).toBeGreaterThan(0);
    expect(Object.keys(stage).length).toBeGreaterThan(0);
  });

  it('lays the nav and the stage out as a column, which is what makes the deficit possible', () => {
    expect(ws.display).toBe('flex');
    expect(ws['flex-direction']).toBe('column');
  });

  it('floors the stage height, which is what forces the deficit onto its sibling', () => {
    // The floor is deliberate: it keeps the stage looking like a stage when its content is sparse.
    // Dropping it was measured to collapse the drawer panel from 520px to 306px at a 480px
    // viewport, so the fix belongs on the nav, not here.
    expect(stage['min-height']).toBeTruthy();
    expect(stage.flex).toBe('1');
  });

  it('refuses to shrink the nav, so the step labels keep their full height', () => {
    expect(nav['flex-shrink']).toBe('0');
  });

  it('keeps the nav a wrapping flex row, so its labels are laid out rather than truncated', () => {
    expect(nav.display).toBe('flex');
    expect(nav['flex-wrap']).toBe('wrap');
  });
});
