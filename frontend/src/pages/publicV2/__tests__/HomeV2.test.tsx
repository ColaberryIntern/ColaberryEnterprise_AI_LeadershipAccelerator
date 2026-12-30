/**
 * HomeV2.test.tsx
 *
 * The Home page since WS1.6: Aleem's v6 Home (kit src/pages/index.html), band for band.
 *
 * Asserts the page's governance guarantees, not just that it renders: no blocked claim appears,
 * the withheld-claims row is stated, every depicted figure is labeled, a band whose claim is not
 * publishable is left out (never shown with a zero), the links point at live addresses, and the
 * markup is the same on every render. The band count is exact, in both directions: Aleem's Home
 * has eight sections, and adding or dropping one is a decision, not a drift.
 *
 * The pixel, overflow (280 and 2560 px) and motion checks need a browser; they live in the WS1.6
 * Playwright evidence scripts, not here.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import HomeV2 from '../HomeV2';
import { surfaces } from '../../../components/publicV2/motion/surfaces';
import { BOOK_CLAIM } from '../homeV6/BookBand';
import { PLATFORM_CLAIM } from '../homeV6/PlatformBand';
import { STATUS, SLOTS } from '../homeV6/RolloutBoard';

/* Claims a test has switched off. Everything else goes to the real registry. */
const mockBlocked = new Set<string>();
jest.mock('../../../components/publicV2/Claim', () => {
  const actual = jest.requireActual('../../../components/publicV2/Claim');
  return {
    ...actual,
    canShow: (key: string, route?: string): boolean =>
      !mockBlocked.has(key) && actual.canShow(key, route),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = (): string =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/']}>
      <HomeV2 />
    </MemoryRouter>,
  );

const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** The markup of one section, bounded by its own closing tag. */
const band = (h: string, id: string): string => {
  const start = h.indexOf(`id="${id}"`);
  expect([id, start > -1]).toEqual([id, true]);
  const open = h.lastIndexOf('<section', start);
  const end = h.indexOf('</section>', start);
  expect([id, end > start]).toEqual([id, true]);
  return h.slice(open, end);
};

afterEach(() => mockBlocked.clear());

describe('HomeV2: governance guarantees', () => {
  it('renders no blocked claim anywhere on the page', () => {
    const text = textOf(html());
    [
      'Claude Code partner',
      'Anthropic / Claude Code',
      'Certified Anthropic Forward Deployed AI Engineer',
      '5,000+',
      '10,000+',
      '$100M',
      'Since 2012',
      '477%',
      '28 to 85',
      '$1,788',
      '$4,500',
      'Vistage',
      'ActionCOACH',
    ].forEach((banned) => expect(text).not.toContain(banned));
  });

  it('omits the four-view console entirely, because the capability is unbuilt', () => {
    const text = textOf(html());
    ['Four roles, one system', 'Executive View', 'Architect View'].forEach((t) =>
      expect(text).not.toContain(t));
  });

  it('states the withheld-claims position rather than quietly omitting it', () => {
    const proof = band(html(), 'proof');
    expect(textOf(proof)).toContain('Track-record claims withheld');
    expect(proof).toContain('class="is-held"');
  });

  it('uses the safe credential wording, not the blocked one', () => {
    const text = textOf(html());
    expect(text).toContain('Certification preparation, aligned to the official Claude architect domains.');
    expect(text).not.toContain('Certified Anthropic Forward Deployed AI Engineer');
  });

  it('shows the capability statement instead of a partner designation', () => {
    expect(textOf(html())).toContain('We build on Claude and Claude Code.');
  });

  it('never uses the word "free" in the page copy', () => {
    expect(textOf(html())).not.toMatch(/\bfree\b/i);
  });
});

describe('HomeV2: structure', () => {
  it('carries the offer as the one h1', () => {
    const h = html();
    expect((h.match(/<h1/g) || []).length).toBe(1);
    const h1 = h.slice(h.indexOf('<h1'), h.indexOf('</h1>'));
    expect(h1).toContain('id="h-t"');
    expect(textOf(h1).replace(/\s+/g, ' ')).toBe('We build, guide and train your company into AI.');
  });

  it('renders exactly Aleem’s eight sections (seven in index.html, plus the cta partial)', () => {
    expect((html().match(/<section/g) || []).length).toBe(8);
  });

  it('carries his bands in his order', () => {
    const text = textOf(html());
    const spine = [
      'We build, guide and train your company',
      'Department by department.',
      'Everyone starts with a pilot.',
      'Build. Guide. Train.',
      'Three steps.',
      'Trust before',
      'Every department’s AI work,',
      'Short on purpose.',
      'See AI run on one of your processes',
    ];
    let at = -1;
    spine.forEach((heading) => {
      const next = text.indexOf(heading);
      expect([heading, next > -1]).toEqual([heading, true]);
      expect([heading, next > at]).toEqual([heading, true]);
      at = next;
    });
  });

  it('puts data-v6 on the page root and keeps his section ids', () => {
    const h = html();
    expect(h.startsWith('<div data-v6="">')).toBe(true);
    ['services', 'how', 'book', 'proof', 'start'].forEach((id) => expect(h).toContain(`id="${id}"`));
  });

  it('carries the card stack, the ribbons, the 3D book and the drawn charts', () => {
    const h = html();
    expect(h).toContain('class="lp-stack"');
    expect((h.match(/class="lp-ribbon/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(h).toContain('lp-book');
    expect((h.match(/class="lp-chart/g) || []).length).toBe(2);
  });

  it('does not bring back a band Aleem’s Home has no room for', () => {
    const h = html();
    ['Who is this for?', 'Built for outcomes', 'Stop reading about it'].forEach((gone) =>
      expect(textOf(h)).not.toContain(gone));
    expect(h).not.toContain('class="cbv2-door"');
    expect(h).not.toContain('cbv2-cint');
  });

  it('section backgrounds: surfaces() leaves the Home markup unchanged, as build.py skips it', () => {
    const h = html();
    expect(surfaces(h)).toBe(h);
  });
});

describe('HomeV2: links go to live addresses', () => {
  it('keeps the live Home’s calls to action on their destinations', () => {
    const h = html();
    expect(h).toMatch(/<a[^>]*href="\/demo-pilot"[^>]*>Book a demo pilot/);
    expect(h).toMatch(/<a[^>]*href="\/services"[^>]*>Compare the three services/);
    expect(h).toContain('href="/try"');
  });

  it('links each of the three services to its page', () => {
    const h = html();
    ['build', 'guide', 'train'].forEach((slug) => expect(h).toContain(`href="/services/${slug}"`));
  });

  it('links on to how it works, pricing, the book, the platform and the proof', () => {
    const h = html();
    ['/how-it-works', '/pricing', '/book', '/platform', '/proof'].forEach((to) =>
      expect(h).toContain(`href="${to}"`));
  });

  it('carries no link to a kit page address', () => {
    const hrefs = Array.from(html().matchAll(/href="([^"]*)"/g)).map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    hrefs.forEach((href) => {
      expect([href, /\.html(#|$)/.test(href)]).toEqual([href, false]);
      expect([href, href.startsWith('/') || href.startsWith('#')]).toEqual([href, true]);
    });
  });
});

describe('HomeV2: every figure is labeled', () => {
  it('labels the rollout board, the platform card and the how-it-works art as sample', () => {
    const h = html();
    expect(textOf(band(h, 'h-t'))).toContain('Sample data');
    expect((textOf(band(h, 'w-t')).match(/\bSample\b/g) || []).length).toBe(2);
    expect(textOf(band(h, 'p-t'))).toContain('Sample data');
  });

  it('labels the two route charts as an illustration, not a forecast', () => {
    expect(textOf(band(html(), 'g-t'))).toContain('Illustration The shape of each route, not a forecast.');
  });

  it('states each rollout stage as a word, never color alone', () => {
    const text = textOf(html());
    Object.values(STATUS).forEach((s) => expect(text).toContain(s.label));
    ['Finance', 'Operations', 'Customer service', 'Sales', 'HR', 'IT &amp; Data'].forEach((d) =>
      expect(text).toContain(d));
  });

  it('describes the book covers for people who cannot see them', () => {
    expect(band(html(), 'book')).toMatch(/alt="[^"]{40,}"/);
  });

  it('asserts no price or percentage in the three-steps band', () => {
    const text = textOf(band(html(), 'how'));
    expect(text).toContain('Find the ROI');
    expect(text).not.toMatch(/\$\s?\d/);
    expect(text).not.toMatch(/\d+\s?%/);
  });
});

describe('HomeV2: a band whose claim is not publishable is left out', () => {
  it('drops the book band, and its figures with it, when the book claim is withheld', () => {
    mockBlocked.add(BOOK_CLAIM);
    const h = html();
    expect(h).not.toContain('id="book"');
    expect(textOf(h)).not.toContain('95%');
    expect(textOf(h)).not.toContain('Trust before');
    expect((h.match(/<section/g) || []).length).toBe(7);
  });

  it('drops the platform band when the product-surface claim is withheld', () => {
    mockBlocked.add(PLATFORM_CLAIM);
    const h = html();
    expect(h).not.toContain('id="p-t"');
    expect(textOf(h)).not.toContain('Every department’s AI work');
  });

  it('shows no zero in place of a missing figure', () => {
    mockBlocked.add(BOOK_CLAIM);
    mockBlocked.add(PLATFORM_CLAIM);
    const text = textOf(html());
    expect(text).not.toMatch(/(^|\s)0%?(\s|$)/);
    expect(text).not.toContain('NaN');
    expect(text).not.toContain('undefined');
  });

  it('renumbers the ledger and keeps the withheld row when a ledger claim is withheld', () => {
    mockBlocked.add('anthropic.capability');
    const proof = band(html(), 'proof');
    expect(textOf(proof)).not.toContain('We build on Claude and Claude Code.');
    expect(textOf(proof)).toContain('Track-record claims withheld');
    expect(proof.match(/lp-ledger__n">(\d+)</g)).toEqual(['lp-ledger__n">01<', 'lp-ledger__n">02<']);
  });
});

describe('HomeV2: idempotency', () => {
  it('renders identical markup twice in a row', () => {
    expect(html()).toBe(html());
  });
});

describe('HomeV2: the rollout board switch', () => {
  it('switches between department by department and company-wide, and back', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(<MemoryRouter initialEntries={['/']}><HomeV2 /></MemoryRouter>);
    });
    const button = (mode: string): HTMLButtonElement =>
      host.querySelector(`button[data-mode="${mode}"]`) as HTMLButtonElement;
    const labels = (): string[] =>
      Array.from(host.querySelectorAll('[data-status-label]')).map((n) => n.textContent || '');
    const look = (mode: 'dept' | 'co'): string[] =>
      ['s1', 's2', 's3', 's4', 's4', 's4'].map((s) => STATUS[SLOTS[mode][s as 's1']].label);

    expect(button('dept').getAttribute('aria-pressed')).toBe('true');
    expect(labels()).toEqual(look('dept'));
    expect((host.querySelector('[data-if="isCo"]') as HTMLElement).hidden).toBe(true);

    act(() => { button('co').click(); });
    expect(button('co').getAttribute('aria-pressed')).toBe('true');
    expect(button('dept').getAttribute('aria-pressed')).toBe('false');
    expect(labels()).toEqual(look('co'));
    expect((host.querySelector('[data-if="isDept"]') as HTMLElement).hidden).toBe(true);

    act(() => { button('dept').click(); });
    expect(labels()).toEqual(look('dept'));

    act(() => { root.unmount(); });
    host.remove();
  });

  it('flips the book and swaps the button label', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(<MemoryRouter initialEntries={['/']}><HomeV2 /></MemoryRouter>);
    });
    const flip = host.querySelector('[data-book-flip]') as HTMLButtonElement;
    const book = host.querySelector('[data-book]') as HTMLElement;
    const before = { cls: book.className, label: flip.textContent };
    act(() => { flip.click(); });
    expect(book.className).not.toBe(before.cls);
    expect(flip.textContent).not.toBe(before.label);
    act(() => { flip.click(); });
    expect(book.className).toBe(before.cls);
    expect(flip.textContent).toBe(before.label);
    act(() => { root.unmount(); });
    host.remove();
  });
});
