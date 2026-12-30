import fs from 'fs';
import path from 'path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * WS2.8: /book in Aleem's v6 design (kit book.html) with the 3D book shared with Home.
 *   Happy        the cover, the title and the order link ("Get the e-book" to the live e-book panel) render.
 *   Failure      with motion off (reduced motion) the 3D book falls back to the flat front cover; and the
 *                e-book send failing keeps the form (BookV2.ebook.test.tsx), a double submit sends once.
 *   Boundary     280 px: nothing on the page asks for more width than a 280 px screen has.
 *   Idempotency  two renders give the same markup.
 * Live facts and destinations: no price, date or ISBN; the attributed 95% only through the claim.
 */
jest.mock('../../../utils/api', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('../../../services/utmService', () => ({ getUTMParams: () => ({}) }));
jest.mock('../../../utils/tracker', () => ({ identifyVisitor: jest.fn() }));

/* eslint-disable import/first */
import api from '../../../utils/api';
import BookV2 from '../BookV2';
import { BOOK_FRONT_ALT, BOOK_IMG } from '../../../components/publicV2/v6/Book3dV6';
import { publicClaim } from '../../../config/claimsRegistry';
import { motionAllowed, SC_ON } from '../../../components/publicV2/motion/motionGate';
import { runShowcaseForRoute } from '../../../components/publicV2/motion/useShowcaseMotion';
/* eslint-enable import/first */

const post = api.post as jest.Mock;
const DIR = path.join(__dirname, '..', 'bookV6');
const readCss = (): string => fs.readFileSync(path.join(DIR, 'bookV6.css'), 'utf8');
const page = (): string => renderToStaticMarkup(<MemoryRouter initialEntries={['/book']}><BookV2 /></MemoryRouter>);

function servePdf(): void {
  (globalThis as unknown as { fetch: jest.Mock }).fetch = jest.fn(() =>
    Promise.resolve({ ok: true, headers: { get: () => 'application/pdf' } }));
}

let host: HTMLDivElement;
let root: Root;
async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter initialEntries={['/book']}><BookV2 /></MemoryRouter>); });
}
function unmount(): void { act(() => root.unmount()); host.remove(); }

beforeEach(() => { post.mockReset(); servePdf(); });

describe('happy: cover, title and order link', () => {
  it('renders his title with its accent word, the governed lead, the byline and the 3D book', () => {
    const h = page();
    expect(h).toContain('<h1 class="b-hero__title c-hero__title">Trust before <span class="c-accent">intelligence.</span></h1>');
    expect(h).toContain(`<p class="c-hero__lead">${publicClaim('book.trust.attributed', '/book')}</p>`);
    expect(h).toContain('<strong>Ram Katamaraja</strong>CEO, Colaberry · author of Trust Before Intelligence');
    expect(h).toMatch(/<div class="lp-book bk6-flat" data-book="">/);
  });

  it('the front cover is the hero image: his webp, eager, fetchpriority high; back and spine lazy', () => {
    const h = page();
    const front = h.match(/<img class="lp-book__face lp-book__front"[^>]*>/)![0];
    expect(front).toContain(`src="${BOOK_IMG.front}"`);
    expect(front).toContain(`alt="${BOOK_FRONT_ALT}"`);
    expect(front).toContain('fetchpriority="high"');
    expect(front).not.toContain('loading=');
    expect(h).toMatch(/<img class="lp-book__face lp-book__back"[^>]*loading="lazy"/);
    expect(h).toMatch(/<img class="lp-book__spine"[^>]*alt=""[^>]*loading="lazy"/);
    // The cover file exists where the app serves it (frontend/public).
    expect(fs.existsSync(path.join(__dirname, '..', '..', '..', '..', 'public', BOOK_IMG.front))).toBe(true);
  });

  it('the order link goes to the live e-book panel, and the panel holds the live form once the PDF is served', async () => {
    expect(page()).toContain('<a class="b-btn" href="#cbv2-book-copy">Get the e-book');
    await mount();
    await act(async () => { await Promise.resolve(); });
    const panel = host.querySelector('#cbv2-book-copy')!;
    expect(panel.className).toBe('c-panel');
    expect(panel.closest('section')!.id).toBe('copy');
    expect(panel.querySelector('form #bk-email')).not.toBeNull();
    unmount();
  });

  it('keeps every live destination: ideas anchor, /demo-pilot from the author band and the closing band', () => {
    const h = page();
    expect(h).toContain('<a class="b-btn b-btn--secondary" href="#ideas">The ideas in practice</a>');
    expect(h).toContain('<section class="b-section b-section--alt lp-sec lp-sf--dots" id="ideas">');
    expect(h).toContain('<a class="b-btn b-btn--secondary" href="/demo-pilot">Talk to us about the ideas</a>');
    expect(h).toContain('<a class="b-btn" href="/demo-pilot">Book a demo pilot');
    expect(h).toContain('href="/try"');
    expect(h).toContain('<a href="/">Home</a>');
  });

  it('each "So we" line is the label plus ONE text node, as his markup (two nodes shape the line differently)', async () => {
    await mount();
    const lines = [...host.querySelectorAll('.c-sowe')];
    expect(lines).toHaveLength(3);
    lines.forEach((p) => {
      expect(p.childNodes).toHaveLength(2);
      expect(p.childNodes[1].nodeType).toBe(3);
      expect(p.childNodes[1].textContent).toMatch(/^ [A-Z]/);
    });
    unmount();
  });

  it('states no price, date or ISBN, and never says "free"', () => {
    const text = page().replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/\$\s?\d|ISBN|\b(19|20)\d\d\b/);
    expect(text).not.toMatch(/\bfree\b/i);
    expect(text).not.toMatch(/\u2014/);
  });
});

describe('failure: with motion off the 3D book is the flat cover', () => {
  it('reduced motion lays the book flat, front facing, and hides the edge-on spine, edge and top', () => {
    const cssText = readCss().replace(/\/\*[\s\S]*?\*\//g, '');
    const reduce = cssText.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*)\}\s*$/);
    expect(reduce).not.toBeNull();
    expect(reduce![1]).toMatch(/\.lp-book\.bk6-flat \.lp-book__obj \{ transform: none; \}/);
    expect(reduce![1]).toMatch(/\.lp-book\.bk6-flat\.is-flipped \.lp-book__obj \{ transform: rotateY\(180deg\); \}/);
    expect(reduce![1]).toMatch(/\.lp-book__spine,[\s\S]*\.lp-book__edge,[\s\S]*\.lp-book__top \{ visibility: hidden; \}/);
    // The flat rule never applies with motion allowed: nothing outside the reduce block touches the book.
    expect(cssText.replace(reduce![0], '')).not.toMatch(/lp-book/);
  });

  it('reduced motion: no motion layer runs, so nothing spins or hides the cover', () => {
    const win = { matchMedia: (q: string) => ({ matches: !q.includes('no-preference') }), navigator: {} } as unknown as Window;
    expect(motionAllowed(win)).toBe(false);
    document.documentElement.classList.remove(SC_ON);
    const load = jest.fn();
    runShowcaseForRoute(load)();
    expect(load).not.toHaveBeenCalled();
  });

  it('the flip button still turns the flat book over, and back', async () => {
    await mount();
    const btn = host.querySelector<HTMLButtonElement>('[data-book-flip]')!;
    expect(btn.textContent).toBe('See the back cover');
    act(() => btn.click());
    expect(host.querySelector('[data-book]')!.className).toBe('lp-book bk6-flat is-flipped');
    expect(btn.textContent).toBe('See the front cover');
    act(() => btn.click());
    expect(host.querySelector('[data-book]')!.className).toBe('lp-book bk6-flat');
    unmount();
  });

  it('a second submit while the first is sending makes one request', async () => {
    let release: () => void = () => undefined;
    post.mockImplementation(() => new Promise((r) => { release = () => r({ data: {} }); }));
    await mount();
    await act(async () => { await Promise.resolve(); });
    const set = (sel: string, v: string) => {
      const el = host.querySelector<HTMLInputElement>(sel)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
      act(() => { el.dispatchEvent(new Event('input', { bubbles: true })); });
    };
    set('#bk-name', 'Dana Reader'); set('#bk-email', 'dana@example.com'); set('#bk-phone', '(214) 555-0100');
    act(() => host.querySelector<HTMLInputElement>('#bk-consent')!.click());
    const form = host.querySelector('#cbv2-book-copy form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => { release(); await Promise.resolve(); });
    expect(host.textContent).toContain('Your copy is ready.');
    unmount();
  });
});

describe('boundary: 280 px', () => {
  it('no fixed width on the page wider than 280 px: the book is his clamp(170px...), the field grid min(100%, 200px)', () => {
    const src = ['BookHeroBand.tsx', 'BookIdeasBand.tsx', 'BookAuthorBand.tsx', 'BookEbookCard.tsx', 'bookV6.css']
      .map((f) => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n');
    const widths = [...src.matchAll(/(?:min-|max-)?width:\s*(\d+)px/g)].map((m) => +m[1]);
    expect(widths.filter((w) => w > 280)).toEqual([]);
    expect(src).toContain('minmax(min(100%, 200px), 1fr)');
    expect(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'styles', 'enterpriseV6', 'site.css'), 'utf8'))
      .toContain('.lp-book{--bw:clamp(170px,17vw,250px)');
  });

  it('the longest unbroken word in the hero fits a 280 px column', () => {
    const words = page().replace(/<[^>]+>/g, ' ').split(/\s+/);
    expect(Math.max(...words.map((w) => w.length))).toBeLessThan(20);
  });
});

describe('idempotency: two renders give the same markup', () => {
  it('server renders match', () => {
    expect(page()).toBe(page());
  });

  it('mounting twice gives the same DOM', async () => {
    await mount();
    await act(async () => { await Promise.resolve(); });
    const first = host.innerHTML;
    unmount();
    await mount();
    await act(async () => { await Promise.resolve(); });
    expect(host.innerHTML).toBe(first);
    unmount();
  });
});
