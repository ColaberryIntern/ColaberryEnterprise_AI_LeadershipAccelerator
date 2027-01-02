/**
 * PricingV2.test.tsx (WS2.4)
 *
 * /pricing is Aleem's v6 page (kit src/pages/pricing.html). Held here:
 *   - THE FIGURE RULE: every price and program length on the page is read from ONE object,
 *     config/pricingFigures.ts, which holds the live site's current figures until Ali confirms
 *     the price sheet (M1). `strayFigures` walks the rendered page and fails on any text or
 *     accessible name holding a digit that is not a marked config figure (`data-figure`) equal to
 *     its config value. The only other digits allowed are a step number, the comparison row count
 *     and the labeled illustration (`data-figure-kind`), none of which may hold a currency or a
 *     duration. Fixtures prove it catches a typed price; a second render with every config figure
 *     swapped proves no figure is typed into the markup.
 *   - the plan cards each show their config price (happy path), two renders give the same markup
 *     (idempotency); the longest plan name at 280 px needs a browser (ws24-stack.js in the run
 *     directory), and here the card holding it is pinned to the layout that lets it wrap;
 *   - his bands in his order with his section backgrounds (his dist/ class list), the live
 *     destinations of every button, and the honesty guards the V2 page carried.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import PricingV2 from '../PricingV2';
import { PRICING_FIGURES, TIER_FIGURE } from '../../../config/pricingFigures';
import type { PricingFigures } from '../../../config/pricingFigures';
import { BUILD_LADDER, COMPARE_ROWS, PRICING_TIERS, SERVICE_SHAPES } from '../../../config/v2Pricing';
import { publicClaim } from '../../../config/claimsRegistry';
import { isV6Ported } from '../../../components/publicV2/behavior/v6PortedRoutes';
import { FUND_MONTHS, MOMENTS } from '../pricingV6/PricingFundBand';
import { simulate } from '../fundingModel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = (): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={['/pricing']}><PricingV2 /></MemoryRouter>);
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

let host: HTMLDivElement | null = null;
let root: Root | null = null;
function mount(): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root!.render(<MemoryRouter initialEntries={['/pricing']}><PricingV2 /></MemoryRouter>); });
  return host;
}
afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  if (host) host.remove();
  root = null;
  host = null;
});

/* ------------------------------------------------------------------ the figure rule -- */

const DIGIT = /\d/;
const CURRENCY = /\$\s?\d/;
const DURATION = /\d+[-\s](?:day|week|month|year)s?\b/i;
const ILLUSTRATION_CAPTION = 'Illustration only, not a forecast.';

/**
 * Every digit under `page` that is not read from `figures`. Returns a description of each.
 *   [data-figure="<key>"]           the element's whole text must equal figures[key]
 *   [data-figure-kind="step"]       "Step N", N within the live ladder
 *   [data-figure-kind="count"]      the live comparison row count
 *   [data-figure-kind="illustration"] any number, but no currency or duration, and the scope
 *                                   must carry the "Illustration only" caption
 */
function strayFigures(page: Element, figures: PricingFigures): string[] {
  const out: string[] = [];
  const check = (el: Element, value: string, what: string): void => {
    const fig = el.closest('[data-figure]');
    if (fig) {
      const key = fig.getAttribute('data-figure') as keyof PricingFigures;
      if (fig.textContent !== figures[key]) out.push(`${what} (data-figure="${key}" holds "${fig.textContent}", config says "${figures[key]}")`);
      return;
    }
    const kind = el.closest('[data-figure-kind]');
    const k = kind?.getAttribute('data-figure-kind');
    const whole = (kind?.textContent || '').trim();
    if (k === 'step' && /^Step \d+$/.test(whole) && Number(whole.slice(5)) <= BUILD_LADDER.length) return;
    if (k === 'count' && whole === String(COMPARE_ROWS.length)) return;
    if (k === 'illustration' && !CURRENCY.test(value) && !DURATION.test(value) && (kind?.textContent || '').includes(ILLUSTRATION_CAPTION)) return;
    out.push(what);
  };
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const v = n.nodeValue || '';
    if (DIGIT.test(v) && n.parentElement) check(n.parentElement, v, `"${v.trim()}"`);
  }
  page.querySelectorAll('[aria-label], [title], [alt]').forEach((el) => {
    ['aria-label', 'title', 'alt'].forEach((a) => {
      const v = el.getAttribute(a) || '';
      if (DIGIT.test(v)) check(el, v, `${a} "${v}"`);
    });
  });
  return out;
}

describe('the figure rule: every price and length is read from config/pricingFigures.ts', () => {
  it('finds no stray figure on the page, and every config figure the page shows is marked', () => {
    const page = mount();
    expect(strayFigures(page, PRICING_FIGURES)).toEqual([]);
    const marked = Array.from(page.querySelectorAll('[data-figure]')).map((e) => e.getAttribute('data-figure'));
    // Build card Pilot, Guide terms, ladder Pilot, three plans plus department, FAQ Pilot.
    expect(marked.sort()).toEqual(['department', 'guideCohort', 'individual', 'pilot', 'pilot', 'pilotInline', 'start', 'team'].sort());
  });

  it('FAILURE: a price typed into the markup is caught (outside a mark, inside the illustration, or in a mark that disagrees)', () => {
    const page = mount();
    const plain = document.createElement('p');
    plain.textContent = 'Pilot: From $499/mo';
    page.querySelector('[aria-label="Services and terms"]')!.appendChild(plain);
    expect(strayFigures(page, PRICING_FIGURES)).toEqual(['"Pilot: From $499/mo"']);
    plain.remove();

    const ill = document.createElement('span');
    ill.textContent = '$149';
    page.querySelector('[data-figure-kind="illustration"]')!.appendChild(ill);
    expect(strayFigures(page, PRICING_FIGURES)).toEqual(['"$149"']);
    ill.remove();

    const wrong = page.querySelector('[data-figure="individual"]')!;
    wrong.textContent = '$129';
    expect(strayFigures(page, PRICING_FIGURES)).toEqual(['"$129" (data-figure="individual" holds "$129", config says "$149")']);
  });

  it('FAILURE: a program length typed into copy is caught, and so is a step number beyond the ladder', () => {
    const page = mount();
    const terms = document.createElement('p');
    terms.textContent = 'A 12-month engagement';
    page.querySelector('[aria-label="Steps after the pilot"]')!.appendChild(terms);
    const step = page.querySelector('[data-figure-kind="step"]')!;
    step.textContent = 'Step 9';
    expect(strayFigures(page, PRICING_FIGURES)).toEqual(['"Step 9"', '"A 12-month engagement"']);
  });

  it('nothing is typed: with every config figure swapped, no live figure is left on the page and every swapped one shows', () => {
    const SWAP: PricingFigures = {
      pilot: 'From $7/mo', pilotInline: 'from $7/mo', guideCohort: '9-month', start: 'Nil',
      individual: '$11', team: '$22', department: '$33 at department scale', services: 'Quoted per job',
    };
    let swapped = '';
    let page: HTMLDivElement | null = null;
    let strays: string[] = [];
    jest.isolateModules(() => {
      jest.doMock('../../../config/pricingFigures', () => ({
        ...jest.requireActual('../../../config/pricingFigures'),
        PRICING_FIGURES: SWAP,
        GUIDE_COHORT_LENGTH: SWAP.guideCohort,
      }));
      /* eslint-disable @typescript-eslint/no-var-requires, global-require */
      const R = require('react');
      const Dom = require('react-dom/client');
      const TestUtils = require('react-dom/test-utils');
      const Router = require('react-router-dom');
      const Page = require('../PricingV2').default;
      /* eslint-enable @typescript-eslint/no-var-requires, global-require */
      page = document.createElement('div');
      document.body.appendChild(page);
      const r = Dom.createRoot(page);
      TestUtils.act(() => { r.render(R.createElement(Router.MemoryRouter, { initialEntries: ['/pricing'] }, R.createElement(Page))); });
      swapped = (page.textContent || '').replace(/\s+/g, ' ');
      strays = strayFigures(page, SWAP);
      TestUtils.act(() => { r.unmount(); });
    });
    (page as HTMLDivElement | null)?.remove();
    expect(strays).toEqual([]);
    ['$499', '$149', '$1,200', '$950', '6-month'].forEach((live) => expect([live, swapped.includes(live)]).toEqual([live, false]));
    ['Pilot: From $7/mo', 'A 9-month cohort', '$11', '$22', '$33 at department scale', 'The Pilot is from $7/mo.', 'priced separately: quoted per job.']
      .forEach((s) => expect([s, swapped.includes(s)]).toEqual([s, true]));
  });

  it('the config holds the live site\'s figures (M1 not answered), each the registry\'s approved wording for /pricing', () => {
    expect(PRICING_FIGURES).toEqual({
      pilot: 'From $499/mo',
      pilotInline: 'from $499/mo',
      guideCohort: '6-month',
      start: 'Free',
      individual: '$149',
      team: '$1,200',
      department: '$950 at department scale',
      services: 'Scoped on a call',
    });
    expect(PRICING_FIGURES.pilot).toBe(publicClaim('pricing.enterprisePilot', '/pricing'));
    PRICING_TIERS.forEach((t) => {
      expect(PRICING_FIGURES[TIER_FIGURE[t.key].price]).toBe(publicClaim(t.priceClaim, '/pricing'));
      if (t.secondaryClaim) expect(PRICING_FIGURES[TIER_FIGURE[t.key].alt!]).toBe(publicClaim(t.secondaryClaim, '/pricing'));
    });
    expect(publicClaim('pricing.individual.monthly', '/pricing')).toBeNull();
  });
});

/* ------------------------------------------------------------------ the plan cards -- */

describe('the plan cards', () => {
  it('HAPPY: every plan card shows its config price, and the team card its department figure', () => {
    const page = mount();
    PRICING_TIERS.forEach((t) => {
      const card = page.querySelector(`[data-plan="${t.key}"]`)!;
      expect(card.querySelector('h3')!.textContent).toBe(t.name);
      const fig = TIER_FIGURE[t.key];
      expect(card.querySelector(`[data-figure="${fig.price}"]`)!.textContent).toBe(PRICING_FIGURES[fig.price]);
      if (fig.alt) expect(card.querySelector(`[data-figure="${fig.alt}"]`)!.textContent).toBe(PRICING_FIGURES[fig.alt]);
      expect(card.querySelector('a')!.getAttribute('href')).toBe(t.ctaRoute);
    });
    const build = Array.from(page.querySelectorAll('.lp-bento .b-program')).find((c) => c.querySelector('h3')!.textContent === 'Build.')!;
    expect(build.querySelector('[data-figure="pilot"]')!.textContent).toBe('From $499/mo');
  });

  it('BOUNDARY: the longest plan name sits in a card that can wrap it (min-width 0 grid, no nowrap); the 280 px fit is measured in a browser', () => {
    const longest = [...PRICING_TIERS].sort((a, b) => b.name.length - a.name.length)[0];
    expect(longest.name).toBe('Team and department');
    const page = mount();
    const h3 = page.querySelector(`[data-plan="${longest.key}"] h3`) as HTMLElement;
    expect(h3.style.whiteSpace).toBe('');
    expect(h3.closest('.b-programs')).not.toBeNull();
  });

  it('IDEMPOTENCY: two renders give the same markup', () => {
    expect(html()).toBe(html());
  });
});

/* ------------------------------------------------------------------ his page -- */

describe('his bands, his order, his backgrounds', () => {
  it('section classes match his dist/pricing.html, in order', () => {
    const page = mount();
    expect(Array.from(page.querySelectorAll('section')).map((s) => s.className)).toEqual([
      'b-section lp-sec lp-hero',
      'b-section b-section--alt lp-sec lp-sf--dots',
      'b-section lp-sec lp-sf--berries',
      'b-section b-section--alt lp-sec lp-sf--grid',
      'b-section lp-sec lp-sf--floor',
      'b-section b-section--alt lp-sec lp-sf--rings',
      'b-section lp-sec lp-sf--dots',
      'b-section lp-sec',
    ]);
    expect(page.querySelector('[data-v6]')).not.toBeNull();
    expect(page.querySelectorAll('h1')).toHaveLength(1);
    expect(isV6Ported('/pricing')).toBe(true);
  });

  it('the five steps are the live ladder: only the Pilot carries a price', () => {
    const page = mount();
    const steps = Array.from(page.querySelectorAll('[aria-label="Steps after the pilot"] ol > li'));
    expect(steps.map((s) => s.querySelector('h3')!.textContent)).toEqual(BUILD_LADDER.map((s) => s.name));
    expect(steps.map((s) => s.querySelector('.label')!.textContent)).toEqual(['From $499/mo', ...Array(4).fill('Priced from your business case')]);
  });

  it('keeps every live destination', () => {
    const page = mount();
    const hrefs = (sel: string): string[] => Array.from(page.querySelectorAll(`${sel} a`)).map((a) => a.getAttribute('href') || '');
    expect(hrefs('.lp-hero')).toEqual(['/', '/contact', '/try']);
    expect(hrefs('[aria-label="Services and terms"]')).toEqual([...SERVICE_SHAPES.map((s) => s.ctaRoute), '/demo-pilot']);
    expect(hrefs('[aria-label="Compare the services"]')).toEqual(['/services']);
    expect(hrefs('[aria-label="Platform licenses"]')).toEqual([...PRICING_TIERS.map((t) => t.ctaRoute), '/services']);
    expect(hrefs('#start')).toEqual(['/contact', '/try']);
  });

  it('the comparison link counts the live table', () => {
    expect(textOf(html())).toContain(`side by side on ${COMPARE_ROWS.length} points`);
  });

  it('the illustration says it is one, and is not a forecast', () => {
    const page = mount();
    const ill = page.querySelector('[data-figure-kind="illustration"]')!;
    expect(ill.querySelector('figcaption')!.textContent).toContain(ILLUSTRATION_CAPTION);
  });

  it('the illustration is the live funding model, and draws the bars his dist/ draws', () => {
    // His dist/pricing.html bar heights (px) divided by his 7 px unit, month by month.
    expect(FUND_MONTHS).toEqual([[], [3], [6], [10], [10], [10], [10], [10, 3], [10, 6], [10, 10, 3], [10, 10, 6], [10, 10, 10]]);
    const marked = simulate('self').events.map((e) => `M${e.m}`);
    expect(MOMENTS.map(([m]) => m)).toEqual([...marked, 'M12']);
    const page = mount();
    expect(page.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Value returned each month, stacked by workflow, rising from 0 in month 1 to 30 units in month 12');
  });
});

/* ------------------------------------------------------------------ honesty and copy -- */

describe('honesty and copy', () => {
  it('renders no retired or repo-only price, never a 12-month Guide, and says engagements are scoped', () => {
    const text = textOf(html());
    expect(text).not.toContain('4,500');
    expect(text).not.toContain('1,788');
    expect(text).not.toMatch(/12-month/);
    expect(text).toContain('A 6-month cohort');
    expect(text).toMatch(/[Ss]coped on a call/);
  });

  it('does not claim to issue the credential itself', () => {
    const text = textOf(html());
    expect(text).toContain('issued by the certifying body');
    expect(text).not.toContain('Certified Anthropic Forward Deployed AI Engineer');
  });

  it('no em or en dash and no emoji in what renders', () => {
    const text = textOf(html());
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('no new occurrence of the word the copy ratchet counts: each one rendered is a live v2Pricing string', () => {
    const page = mount();
    const live = new Set<string>([
      ...PRICING_TIERS.flatMap((t) => [t.name, t.blurb, t.ctaLabel, ...t.includes]),
      ...SERVICE_SHAPES.map((s) => s.ctaLabel),
      PRICING_FIGURES.start || '',
    ]);
    const found: string[] = [];
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = (n.nodeValue || '').trim();
      if (/\bfree\b/i.test(v)) found.push(v);
    }
    found.forEach((v) => expect([v, live.has(v)]).toEqual([v, true]));
    expect(found.length).toBeGreaterThan(0);
  });
});
