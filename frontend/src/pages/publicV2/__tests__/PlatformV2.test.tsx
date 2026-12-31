/**
 * PlatformV2.test.tsx (WS2.3)
 *
 * /platform is Aleem's v6 page (kit src/pages/platform.html). Held here:
 *   - THE SAMPLE RULE (Ali, 2026-12-29, Q3 A): every figure on the page sits inside a card with a
 *     visible "Sample" label. `unlabeledFigures` walks the rendered page; a fixture proves it
 *     catches an unlabeled figure, and removing any one label from the real page makes it fail.
 *     A figure is any text (or accessible name) holding a digit, which is broader than "a
 *     metric" on purpose: an ID or a release number in a sample card is labeled too. The named
 *     exceptions are below, each with its reason.
 *   - the readiness card's levels: each tab switches its panel, the arrow keys move between them,
 *     switching away and back returns the first view;
 *   - his bands in his order with his section backgrounds (copied from his dist/);
 *   - the honesty guards the V2 page carried (claim boundaries, no price, no blocked claim, no
 *     unbuilt console, readiness earned from evidence) and the copy rules.
 * Pixels, dark at 390 px, overflow and motion need a browser: ws23-*.js in the run directory.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import PlatformV2 from '../PlatformV2';
import { PLATFORM_LINKS } from '../platformV6/platformV6Data';
import { LEVELS } from '../../../components/publicV2/ReceiptsDrilldown';
import { isV6Ported } from '../../../components/publicV2/behavior/v6PortedRoutes';
import { SHOWROOM_SURFACES } from '../../../config/v2Platform';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = (): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={['/platform']}><PlatformV2 /></MemoryRouter>);
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

let host: HTMLDivElement;
let root: Root;
function mount(): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(<MemoryRouter initialEntries={['/platform']}><PlatformV2 /></MemoryRouter>); });
  return host;
}
afterEach(() => {
  if (root) act(() => { root.unmount(); });
  if (host) host.remove();
});

/* ------------------------------------------------------------------ the Sample rule -- */

const FIGURE = /\d/;

/**
 * Text with a digit that is not a sample figure, and may sit outside a Sample card. Matched
 * against the whole text of the element holding the digit.
 */
const NOT_SAMPLE: readonly (readonly [RegExp, string])[] = [
  [/^\d · For /, 'the section number of a role view ("1 · For leaders")'],
  [/^The 12-week FDE path$/, 'the length of the Train program, a product fact on the live site, not a metric'],
];

/** A label a sighted visitor can read: not screen-reader-only, not aria-hidden, not hidden. */
function visible(el: Element): boolean {
  return !el.closest('.b-sr, .cbv2-sr-only, [aria-hidden="true"], [hidden]');
}

function hasSampleLabel(scope: Element): boolean {
  return Array.from(scope.querySelectorAll('*')).some(
    (el) => el.children.length === 0 && /\bSample\b/.test(el.textContent || '') && visible(el),
  );
}

/**
 * Every figure under `page` that is not inside a `[data-sample-scope]` card with a visible Sample
 * label. The one block of real figures (`[data-real-figures]`, the Engineer gate thresholds) is
 * skipped here and pinned to the live data in its own test.
 */
function unlabeledFigures(page: Element): string[] {
  const out: string[] = [];
  const check = (el: Element, what: string): void => {
    const scope = el.closest('[data-sample-scope]');
    if (scope && hasSampleLabel(scope)) return;
    if (el.closest('[data-real-figures]')) return;
    const whole = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (NOT_SAMPLE.some(([re]) => re.test(whole))) return;
    out.push(what);
  };
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (FIGURE.test(n.nodeValue || '') && n.parentElement) check(n.parentElement, (n.nodeValue || '').trim());
  }
  page.querySelectorAll('[aria-label]').forEach((el) => {
    const label = el.getAttribute('aria-label') || '';
    if (FIGURE.test(label)) check(el, `aria-label "${label}"`);
  });
  return out;
}

describe('the Sample rule: every figure sits beside a visible Sample label', () => {
  it('finds no figure without one on the page (and the page has figures to check)', () => {
    const page = mount();
    expect(page.querySelectorAll('[data-sample-scope]').length).toBe(5);
    expect(unlabeledFigures(page)).toEqual([]);
  });

  it('every card that holds a figure shows its label, as text a visitor reads: his badge in the head, or (the repository card) the foot line', () => {
    const page = mount();
    const where: string[] = [];
    page.querySelectorAll('[data-sample-scope]').forEach((card) => {
      const label = card.querySelector('.lp-art__head [data-sample-label], .lp-art__foot [data-sample-label]');
      expect(label).not.toBeNull();
      expect((label as Element).textContent).toBe('Sample data');
      expect(visible(label as Element)).toBe(true);
      where.push((label as Element).closest('.lp-art__head') ? 'head' : 'foot');
    });
    expect(where).toEqual(['head', 'head', 'head', 'foot', 'head']);
  });

  it('failure path: a figure without a Sample label is reported', () => {
    const fx = document.createElement('div');
    fx.innerHTML = '<div data-sample-scope=""><p class="lp-art__head"><span>Pipeline</span></p><p>42%</p></div>';
    expect(unlabeledFigures(fx)).toEqual(['42%']);
  });

  it('failure path: a label only a screen reader hears does not count', () => {
    const fx = document.createElement('div');
    fx.innerHTML = '<div data-sample-scope=""><span class="b-sr">Sample data</span><p>35</p></div>';
    expect(unlabeledFigures(fx)).toEqual(['35']);
    fx.innerHTML = '<div data-sample-scope=""><span aria-hidden="true">Sample data</span><p>35</p></div>';
    expect(unlabeledFigures(fx)).toEqual(['35']);
  });

  it('failure path: removing any one label from the page leaves its figures unlabeled', () => {
    const page = mount();
    const count = page.querySelectorAll('[data-sample-label]').length;
    expect(count).toBe(5);
    for (let i = 0; i < count; i++) {
      const copy = page.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[data-sample-label]')[i].remove();
      expect([i, unlabeledFigures(copy).length > 0]).toEqual([i, true]);
    }
  });

  it('a figure outside every card is reported, even on the real page', () => {
    const page = mount();
    const stray = document.createElement('p');
    stray.textContent = 'Members enrolled 35';
    page.querySelector('.c-hero')!.appendChild(stray);
    expect(unlabeledFigures(page)).toEqual(['Members enrolled 35']);
  });

  it('the readiness figures stay labeled on every level', () => {
    const page = mount();
    page.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tab) => {
      act(() => { tab.click(); });
      expect(unlabeledFigures(page)).toEqual([]);
    });
  });

  it('the one block of real figures is the Engineer gate, and its numbers are the seeded ones', () => {
    const page = mount();
    const real = page.querySelectorAll('[data-real-figures]');
    expect(real.length).toBe(1);
    const t = real[0].textContent || '';
    expect(t).toContain('The Engineer thresholds above are the real ones');
    // "Real" means the backend seed, not a frontend list: seeders.ts rank 5 (engineer).
    const seeder = fs.readFileSync(path.join(__dirname, '../../../../../backend/src/services/progression/seeders.ts'), 'utf8');
    const line = (seeder.match(/slug: 'engineer', rank: 5[^\r\n]*/) || [''])[0];
    expect(line).not.toBe('');
    const need = (k: string): string => ((line.match(new RegExp(`${k}: (\\d+)`)) || [])[1]);
    expect(t).toContain(`${need('min_evidence')} evidence records`);
    expect(t).toContain(`${need('min_artifacts')} reviewed artifacts`);
    expect(t).toContain(`${need('min_github')} GitHub items`);
    expect(t).toContain(`${need('min_evaluations')} evaluations`);
    expect(line).toContain('requires_ai_approval: true');
    // Attendance does not gate any rank (min_attendance 0, #4892): the page must not claim it does.
    expect(need('min_attendance')).toBe('0');
    expect(t).not.toMatch(/attendance/i);
    LEVELS.forEach((level) => level.rows.forEach((r) => expect(`${r.l}`).not.toBe('Attendance')));
    // The manager view stops at the evidence; it never promises the commit itself.
    expect(t).toContain('It does not open the commit itself.');
  });
});

/* ------------------------------------------------------- the readiness levels (tabs) -- */

const tabs = (p: Element): HTMLElement[] => Array.from(p.querySelectorAll<HTMLElement>('[role="tab"]'));
const panel = (p: Element): HTMLElement => p.querySelector<HTMLElement>('[role="tabpanel"]')!;

describe('happy path: each level switches its panel', () => {
  it('opens on the organization, his picture', () => {
    const page = mount();
    expect(tabs(page).map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(panel(page).textContent).toContain(LEVELS[0].sub);
    expect(panel(page).getAttribute('aria-labelledby')).toBe(tabs(page)[0].id);
  });

  it('a click on each level shows that level, and only that level', () => {
    const page = mount();
    LEVELS.forEach((level, i) => {
      act(() => { tabs(page)[i].click(); });
      expect(tabs(page).map((t) => t.getAttribute('aria-selected') === 'true')).toEqual(LEVELS.map((_, j) => j === i));
      expect(panel(page).getAttribute('aria-labelledby')).toBe(`pl-rd-tab-${i}`);
      expect(panel(page).textContent).toContain(level.sub);
      expect(panel(page).textContent).toContain(level.foot);
      level.rows.forEach((r) => expect(panel(page).textContent).toContain(r.l));
      LEVELS.filter((_, j) => j !== i).forEach((o) => expect(panel(page).textContent).not.toContain(o.foot));
    });
  });

  it('the arrow keys move the selection and the focus, wrapping at the ends', () => {
    const page = mount();
    const press = (key: string): void => {
      const el = document.activeElement as HTMLElement;
      act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    };
    act(() => { tabs(page)[0].focus(); });
    press('ArrowRight');
    expect(document.activeElement).toBe(tabs(page)[1]);
    expect(tabs(page)[1].getAttribute('aria-selected')).toBe('true');
    press('End');
    expect(tabs(page)[2].getAttribute('aria-selected')).toBe('true');
    press('ArrowRight');
    expect(tabs(page)[0].getAttribute('aria-selected')).toBe('true');
    press('ArrowLeft');
    expect(document.activeElement).toBe(tabs(page)[2]);
    expect(tabs(page).map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
  });
});

describe('idempotency', () => {
  it('switching a level twice, or away and back, returns the first view', () => {
    const page = mount();
    const first = page.querySelector('[data-sample-scope] .c-path')!.closest('.lp-art')!.innerHTML;
    act(() => { tabs(page)[1].click(); });
    const person = panel(page).innerHTML;
    act(() => { tabs(page)[1].click(); });
    expect(panel(page).innerHTML).toBe(person);
    act(() => { tabs(page)[0].click(); });
    expect(page.querySelector('[data-sample-scope] .c-path')!.closest('.lp-art')!.innerHTML).toBe(first);
  });

  it('renders the same markup every time', () => {
    expect(html()).toBe(html());
  });
});

/* ---------------------------------------------------------------- his page, his order -- */

/** His dist/platform.html section tags, in order (build.py surfaces() applied). */
const DIST_SECTIONS = [
  'class="b-section lp-sec lp-hero c-heroSec"',
  'class="b-section lp-sec" id="inside" aria-label="For leaders"',
  'class="b-section b-section--alt lp-sec lp-sf--dots" aria-label="For project tracking"',
  'class="b-section lp-sec lp-sf--berries" aria-label="For proof"',
  'class="b-section b-section--alt lp-sec lp-sf--grid" aria-label="For your people"',
  'class="b-section lp-sec lp-island" data-theme="dark"',
  'class="b-section lp-sec" id="start" aria-labelledby="c-t"',
];

describe('his bands', () => {
  it('renders his seven sections, in his order, with his section backgrounds', () => {
    const tags = [...html().matchAll(/<section ([^>]*)>/g)].map((m) => m[1].replace(/ style="[^"]*"/, ''));
    expect(tags).toEqual(DIST_SECTIONS);
  });

  it('marks the page root for the v6 styles, and the route takes the dark theme', () => {
    expect(html().startsWith('<div data-v6="">')).toBe(true);
    expect(isV6Ported('/platform')).toBe(true);
  });

  it('alternates the picture side, as his page does', () => {
    const splits = [...html().matchAll(/class="(c-split[^"]*)"/g)].map((m) => m[1]);
    expect(splits).toEqual(['c-split', 'c-split c-split--flip', 'c-split', 'c-split c-split--flip']);
  });

  it('has exactly one h1, and the four role views, numbered', () => {
    const h = html();
    expect((h.match(/<h1/g) || []).length).toBe(1);
    const t = textOf(h);
    ['1 · For leaders', '2 · For project tracking', '3 · For proof', '4 · For your people'].forEach((s) => expect(t).toContain(s));
  });

  it('links to live addresses: the workspace, the first role view, the three service pages', () => {
    const h = html();
    expect(h).toContain(`href="${PLATFORM_LINKS.workspace}"`);
    expect(h).toContain('href="#inside"');
    ['/services/build', '/services/guide', '/services/train'].forEach((p) => expect(h).toContain(`href="${p}"`));
    expect(h).not.toMatch(/href="[^"#/][^"]*\.html"/);
  });

  it('boundary: the readiness grids stack on a narrow phone (his min(100%, ...) tracks)', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../../styles/enterpriseV6/site.css'), 'utf8');
    expect(css).toMatch(/\.c-path\{grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,140px\),1fr\)\)\}/);
    expect(css).toMatch(/\.c-stats\{[^}]*minmax\(min\(100%,120px\),1fr\)/);
  });
});

/* ------------------------------------------------------------ honesty and copy rules -- */

describe('honesty guards carried from the V2 page', () => {
  it('depicts no showroom surface as a diagram node, a tooltip or a tab', () => {
    const h = html();
    (h.match(/<svg[\s\S]*?<\/svg>/g) || []).forEach((svg) => {
      expect(svg).toMatch(/^<svg[^>]*aria-hidden="true"/);
      expect(svg).not.toMatch(/<title|<text/);
    });
    const tabTexts = [...h.matchAll(/<(\w+)[^>]*role="tab"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => textOf(m[2]));
    expect(tabTexts.length).toBe(3);
    SHOWROOM_SURFACES.forEach((s) => tabTexts.forEach((t) => expect(t).not.toContain(s.label)));
  });

  it('never depicts the unbuilt four-view console as a product surface', () => {
    const t = textOf(html());
    ['Executive View', 'Builder View', 'Architect View', 'Proof View', 'Four roles, one system'].forEach((s) => expect(t).not.toContain(s));
  });

  it('exposes no admin route', () => expect(html()).not.toMatch(/\/admin\b/));
  it('never calls the work production-grade', () => expect(textOf(html())).not.toMatch(/production-grade/i));
  it('never claims Claude Code as an embedded runtime', () => {
    expect(textOf(html())).not.toMatch(/(built|powered|runs|running)\s+on\s+Claude\s+Code/i);
  });

  it('renders no blocked claim and no price', () => {
    const t = textOf(html());
    ['Claude Code partner', 'Certified Anthropic Forward Deployed AI Engineer', '5,000+', '10,000+', '$100M', 'Since 2012', '477%', '$1,788']
      .forEach((b) => expect(t).not.toContain(b));
    expect(t).not.toMatch(/\$\s?[\d,]/);
  });

  it('says readiness is earned from evidence, not self-reported', () => {
    const t = textOf(html());
    expect(t).toMatch(/computed from evidence, not attendance/);
    expect(t).toMatch(/self-reported/);
  });

  it('shows the repository picture with one criterion still pending', () => {
    const t = textOf(html());
    expect(t).toContain('your-org/order-exceptions');
    expect(t).toMatch(/AC-\d Pending/);
  });
});

describe('copy rules', () => {
  const t = textOf(html());
  it('never says free', () => expect(t.toLowerCase()).not.toMatch(/\bfree\b/));
  it('carries no em or en dash and no emoji', () => {
    expect(t).not.toMatch(/[\u2013\u2014]/);
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
