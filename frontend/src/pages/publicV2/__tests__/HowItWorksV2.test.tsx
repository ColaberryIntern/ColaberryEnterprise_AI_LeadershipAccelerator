/**
 * HowItWorksV2.test.tsx (WS2.2)
 *
 * /how-it-works is Aleem's v6 page (kit src/pages/how-it-works.html). Held here: his bands in his
 * order with his section backgrounds (copied from his dist/ below), the three steps with their
 * headings and the page's links, a step without body text left out rather than rendered empty,
 * the grids that let the steps stack on a narrow phone, the same markup on every render, the
 * route in the v6 list, and the copy rules (no price, no "free", no dashes, no emoji). Pixels,
 * overflow at 280 px and motion need a browser; they live in the WS2.2 Playwright evidence
 * scripts (ws22-*.js in the run directory).
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import HowItWorksV2 from '../HowItWorksV2';
import HowStepsBand, { HOW_STEPS, visibleSteps } from '../howItWorksV6/HowStepsBand';
import type { HowStep } from '../howItWorksV6/HowStepsBand';
import { HOW_LINKS } from '../howItWorksV6/howV6Parts';
import { isV6Ported } from '../../../components/publicV2/behavior/v6PortedRoutes';
import { trackEvent } from '../../../utils/tracker';

jest.mock('../../../utils/tracker', () => ({ trackEvent: jest.fn(), initTracker: jest.fn() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={['/how-it-works']}><HowItWorksV2 /></MemoryRouter>);
const steps = (list: readonly HowStep[]): string =>
  renderToStaticMarkup(<MemoryRouter><HowStepsBand steps={list} /></MemoryRouter>);

const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const hrefs = (h: string): string[] => [...h.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
/** The #how band only. */
const howBand = (h: string): string => {
  const from = h.indexOf('id="how"');
  return h.slice(from, h.indexOf('</section>', from));
};

/** His dist/how-it-works.html section tags, in order (build.py surfaces() applied). */
const DIST_SECTIONS = [
  'class="b-section lp-sec lp-hero"',
  'class="b-section b-section--alt lp-sec" id="how" aria-labelledby="w-t"',
  'class="b-section lp-sec lp-sf--dots" aria-label="Your pace"',
  'class="b-section lp-sec lp-sf--berries" aria-label="Funding"',
  'class="b-section lp-sec lp-sf--grid" aria-label="How engagements grow"',
  'class="b-section b-section--alt lp-sec lp-sf--floor" aria-label="Value"',
  'class="b-section lp-sec lp-sf--rings" aria-label="Questions"',
  'class="b-section lp-sec" id="start" aria-labelledby="c-t"',
];

describe('happy path: the page and its three steps', () => {
  it('renders his eight sections, in his order, with his section backgrounds', () => {
    const tags = [...page().matchAll(/<section ([^>]*)>/g)].map((m) => m[1].replace(/ style="[^"]*"/, ''));
    expect(tags).toEqual(DIST_SECTIONS);
  });

  it('marks the page root for the v6 page styles', () => {
    expect(page().startsWith('<div data-v6="">')).toBe(true);
  });

  it('renders all three steps, numbered, with their headings and checklists', () => {
    const band = howBand(page());
    const titles = [...band.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]);
    expect(titles).toEqual(['Find the ROI', 'Prove it with a demo pilot', 'Roll it out, leader by leader']);
    expect([...band.matchAll(/<span class="lp-node"[^>]*>(\d)<\/span>/g)].map((m) => m[1])).toEqual(['1', '2', '3']);
    HOW_STEPS.forEach((s) => s.points.forEach((p) => expect(band).toContain(p)));
    // The starting step is named in words, not by its accent color alone.
    expect(textOf(band)).toContain('Where everyone starts');
  });

  it('links each call to action to a live address, and keeps the live demo pilot destination', () => {
    const h = page();
    const links = hrefs(h);
    expect(links).toEqual(expect.arrayContaining(['/', '/demo-pilot?source=how-it-works', '/services', '/proof', '/demo-pilot', '/try']));
    // No flat file names from his kit survive the port.
    links.forEach((x) => expect([x, /\.html/.test(x)]).toEqual([x, false]));
    expect(h).toContain(`href="${HOW_LINKS.demoPilot}"`);
    expect(textOf(h)).toContain('See the published records');
  });

  it('is a v6 route, so it may show the dark theme', () => {
    expect(isV6Ported('/how-it-works')).toBe(true);
  });
});

describe('failure path: a step with nothing to say is left out', () => {
  const broken: HowStep[] = [
    HOW_STEPS[0],
    { ...HOW_STEPS[1], body: '   ' },
    HOW_STEPS[2],
  ];

  it('visibleSteps drops a step without body text, and one without a title', () => {
    expect(visibleSteps(broken).map((s) => s.title)).toEqual(['Find the ROI', 'Roll it out, leader by leader']);
    expect(visibleSteps([{ ...HOW_STEPS[0], title: '' }])).toEqual([]);
  });

  it('renders the remaining steps numbered 1 and 2, with no empty card', () => {
    const h = steps(broken);
    expect((h.match(/<li style="background/g) || []).length).toBe(2);
    expect([...h.matchAll(/<span class="lp-node"[^>]*>(\d)<\/span>/g)].map((m) => m[1])).toEqual(['1', '2']);
    expect(h).not.toContain('Prove it with a demo pilot');
    expect(h).not.toMatch(/<p style="[^"]*">\s*<\/p>/);
    expect(h).not.toMatch(/<h3[^>]*>\s*<\/h3>/);
  });

  it('renders the band head and an empty list, never a broken card, when no step survives', () => {
    const h = steps([{ ...HOW_STEPS[0], body: '' }]);
    expect(h).toContain('Three steps.');
    expect(h).not.toContain('lp-node');
  });
});

describe('boundary: a narrow phone (280 px)', () => {
  it('lays every card grid out so it falls to one column below its minimum width', () => {
    // Each grid's minimum is min(100%, N px): at 280 px a column never asks for more than the
    // screen, so the steps and cards stack instead of overflowing. The browser check is ws22-motion.
    const grids = [...page().matchAll(/grid-template-columns:([^;"]*)/g)].map((m) => m[1].trim());
    const auto = grids.filter((g) => g.startsWith('repeat(auto-fit'));
    expect(auto.length).toBeGreaterThanOrEqual(5);
    auto.forEach((g) => expect(g).toMatch(/^repeat\(auto-fit, minmax\(min\(100%, \d+px\), 1fr\)\)$/));
  });
});

describe('idempotency', () => {
  it('two renders give the same markup', () => {
    expect(page()).toBe(page());
    expect(steps(HOW_STEPS)).toBe(steps(HOW_STEPS));
  });
});

describe('copy rules', () => {
  const t = textOf(page());
  it('states no price', () => expect(t).not.toMatch(/\$\s?\d/));
  it('never says free', () => expect(t.toLowerCase()).not.toMatch(/\bfree\b/));
  it('carries no em or en dash and no emoji', () => {
    expect(t).not.toMatch(/[\u2013\u2014]/);
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
  });
  it('claims no duration on the pace tracks', () => {
    expect(t).not.toMatch(/\bmonth \d+|\d+ (weeks|months)\b/i);
    expect(t).toContain('Later');
  });
});

describe('the demo pilot button is still measured', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (trackEvent as jest.Mock).mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('fires cta_click with the live event name', () => {
    act(() => {
      root.render(<MemoryRouter initialEntries={['/how-it-works']}><HowItWorksV2 /></MemoryRouter>);
    });
    const cta = container.querySelector('a[href="/demo-pilot?source=how-it-works"]') as HTMLAnchorElement;
    act(() => {
      cta.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(trackEvent).toHaveBeenCalledWith('cta_click', expect.objectContaining({ cta_name: 'how_it_works_enquiry', page: '/how-it-works' }));
  });
});
