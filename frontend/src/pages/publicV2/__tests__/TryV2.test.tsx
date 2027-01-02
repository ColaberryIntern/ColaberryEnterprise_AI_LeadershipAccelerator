/**
 * TryV2.test.tsx (WS2.6)
 *
 * /free-workspace is Aleem's v6 free-workspace.html with his try.html folded in. Held here:
 *   - THE SAMPLE RULE: every figure on the page sits inside a block with a visible "Sample data"
 *     label (the Platform page's rule and scanner). A fixture proves it catches an unlabeled
 *     figure, and removing any one label from the real page makes it fail.
 *   - THE INVITE FORM sends nothing (tryV6/inviteCheck.ts says why: no endpoint exists that an
 *     anonymous page may call). Happy, failure, boundary (254 characters) and double submit, each
 *     asserting that no request leaves the page.
 *   - his bands in order with his section backgrounds; every live destination;
 *   - the honesty guards the V2 page carried: no price, no invented free-vs-paid matrix, the two
 *     evidenced paid categories, the sample warning; and the copy rules.
 * /try staying ManagementPreviewPage is held in routes/__tests__/tryRouteGuard.test.tsx.
 * Pixels, overflow and motion need a browser: ws26-*.js in the run directory.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import TryV2 from '../TryV2';
import HomeV2 from '../HomeV2';
import PlatformV2 from '../PlatformV2';
import { FREE_INCLUDES, PAID_BOUNDARIES, ARRIVAL_NOTE } from '../../../config/v2Try';
import { isV6Ported } from '../../../components/publicV2/behavior/v6PortedRoutes';
import { checkInvite, EMAIL_MAX, INVALID_MESSAGE, previewMessage } from '../tryV6/inviteCheck';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = (): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={['/free-workspace']}><TryV2 /></MemoryRouter>);
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

let host: HTMLDivElement;
let root: Root;
function mount(): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(<MemoryRouter initialEntries={['/free-workspace']}><TryV2 /></MemoryRouter>); });
  return host;
}
afterEach(() => {
  if (root) act(() => { root.unmount(); });
  if (host) host.remove();
  jest.restoreAllMocks();
});

/* ------------------------------------------------------------------ the Sample rule -- */

const FIGURE = /\d/;

/** A label a sighted visitor can read: not screen-reader-only, not aria-hidden, not hidden. */
function visible(el: Element): boolean {
  return !el.closest('.b-sr, .cbv2-sr-only, [aria-hidden="true"], [hidden]');
}

function hasSampleLabel(scope: Element): boolean {
  return Array.from(scope.querySelectorAll('*')).some(
    (el) => el.children.length === 0 && /\bSample\b/.test(el.textContent || '') && visible(el),
  );
}

/** Every figure under `page` outside a `[data-sample-scope]` with a visible Sample label. The
 *  closing band's step numbers ("01" to "03", `[data-step]`) are positions, not figures. */
function unlabeledFigures(page: Element): string[] {
  const out: string[] = [];
  const check = (el: Element, what: string): void => {
    const scope = el.closest('[data-sample-scope]');
    if (scope && hasSampleLabel(scope)) return;
    if (el.closest('[data-step]')) return;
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
  it('finds no figure without one (and the page has figures to check)', () => {
    const page = mount();
    expect(page.querySelectorAll('[data-sample-scope]').length).toBe(4);
    expect(textOf(page.innerHTML)).toMatch(/1,640/);
    expect(unlabeledFigures(page)).toEqual([]);
  });

  it('each block shows "Sample data" as text a visitor reads', () => {
    const page = mount();
    page.querySelectorAll('[data-sample-scope]').forEach((scope) => {
      const label = scope.querySelector('[data-sample-label]');
      expect(label).not.toBeNull();
      expect((label as Element).textContent).toBe('Sample data');
      expect(visible(label as Element)).toBe(true);
    });
  });

  it('catches an unlabeled figure (fixture)', () => {
    const page = document.createElement('div');
    page.innerHTML = '<div data-sample-scope=""><p>63%</p></div><p>Sample data</p>';
    expect(unlabeledFigures(page)).toEqual(['63%']);
  });

  it.each([0, 1, 2, 3])('fails when the label of block %i is removed', (i) => {
    const page = mount();
    const scope = page.querySelectorAll('[data-sample-scope]')[i];
    (scope.querySelector('[data-sample-label]') as Element).remove();
    expect(unlabeledFigures(page).length).toBeGreaterThan(0);
  });

  it('the hero picture says "sample data" in its accessible name too', () => {
    const page = mount();
    expect(page.querySelector('.c-duo')?.getAttribute('aria-label')).toMatch(/on sample data/);
  });
});

/* ------------------------------------------------------------------ the invite form -- */

type Sent = { fetch: jest.Mock; xhr: jest.SpyInstance; beacon: jest.Mock };
function watchNetwork(fetchImpl?: () => Promise<unknown>): Sent {
  const fetch = jest.fn(fetchImpl || (() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })));
  (globalThis as unknown as { fetch: unknown }).fetch = fetch;
  const beacon = jest.fn(() => true);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  const xhr = jest.spyOn(XMLHttpRequest.prototype, 'open');
  return { fetch, xhr, beacon };
}
const sends = (s: Sent): number => s.fetch.mock.calls.length + s.xhr.mock.calls.length + s.beacon.mock.calls.length;

function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function submit(page: Element): void {
  act(() => {
    (page.querySelector('form[data-preview-form]') as HTMLFormElement)
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
const status = (page: Element): HTMLElement => page.querySelector('[data-preview-status]') as HTMLElement;
const email = (page: Element): HTMLInputElement => page.querySelector('#inv-email') as HTMLInputElement;

describe('the invite form answers in place and sends nothing', () => {
  it('happy: a valid address is answered with what a real account would do, and no request leaves', () => {
    const net = watchNetwork();
    const page = mount();
    type(email(page), 'teammate@company.com');
    submit(page);
    expect(status(page).textContent).toBe(previewMessage('teammate@company.com'));
    expect(status(page).getAttribute('data-state')).toBe('preview');
    expect(status(page).getAttribute('role')).toBe('status');
    expect(email(page).getAttribute('aria-invalid')).toBeNull();
    expect(sends(net)).toBe(0);
  });

  it('failure: with an endpoint that would answer 500, nothing calls it; an invalid address shows the failure state', () => {
    const net = watchNetwork(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }));
    const page = mount();
    type(email(page), 'not-an-address');
    submit(page);
    expect(status(page).textContent).toBe(INVALID_MESSAGE);
    expect(status(page).getAttribute('data-state')).toBe('invalid');
    expect(email(page).getAttribute('aria-invalid')).toBe('true');
    expect(email(page).getAttribute('aria-describedby')).toBe(status(page).id);
    submit(page);
    type(email(page), 'teammate@company.com');
    submit(page);
    expect(status(page).getAttribute('data-state')).toBe('preview');
    expect(sends(net)).toBe(0);
  });

  it('failure: an empty submit is the failure state, not a silent no-op', () => {
    const page = mount();
    submit(page);
    expect(status(page).textContent).toBe(INVALID_MESSAGE);
  });

  it('boundary: a 254-character address is accepted, 255 is not, and the field caps at 254', () => {
    const local = 'a'.repeat(64);
    const at254 = `${local}@${'b'.repeat(254 - 64 - 1 - 4)}.com`;
    expect(at254).toHaveLength(254);
    expect(checkInvite(at254)).toEqual({ kind: 'preview', message: previewMessage(at254) });
    expect(checkInvite(`a${at254}`).kind).toBe('invalid');
    expect(EMAIL_MAX).toBe(254);
    const net = watchNetwork();
    const page = mount();
    expect(email(page).maxLength).toBe(254);
    type(email(page), at254);
    submit(page);
    expect(status(page).textContent).toBe(previewMessage(at254));
    expect(status(page).style.overflowWrap).toBe('anywhere');
    expect(sends(net)).toBe(0);
  });

  it('idempotency: a double submit sends nothing and leaves one identical answer', () => {
    const net = watchNetwork();
    const page = mount();
    type(email(page), ' teammate@company.com ');
    submit(page);
    const first = status(page).outerHTML;
    submit(page);
    expect(status(page).outerHTML).toBe(first);
    expect(page.querySelectorAll('[data-preview-status]').length).toBe(1);
    expect(checkInvite('x@y.co')).toEqual(checkInvite('x@y.co'));
    expect(sends(net)).toBe(0);
  });
});

/* ------------------------------------------------------------------ structure -- */

describe('his bands, his order, live destinations', () => {
  it('renders his sections in order with the surfaces his build would give them', () => {
    const page = mount();
    const classes = Array.from(page.querySelectorAll('[data-v6] > section')).map((s) => s.className);
    expect(classes).toEqual([
      'b-section lp-sec lp-hero c-heroSec',
      'b-section lp-sec lp-sf--dots',
      'b-section lp-sec lp-sf--berries',
      'b-section lp-sec lp-sf--grid',
      'b-section lp-sec lp-sf--floor',
      'b-section lp-sec lp-sf--rings',
      'b-section lp-sec lp-island',
    ]);
    expect(page.querySelector('#invite')).not.toBeNull();
  });

  it('keeps every live destination', () => {
    const h = html();
    expect((h.match(/href="\/try"/g) || []).length).toBe(2);
    ['/pricing', '/services', '/lab', '/platform', '/'].forEach((to) => expect(h).toContain(`href="${to}"`));
    expect(h).not.toMatch(/href="[^"]*\.html"/);
    expect(h).not.toContain('enterprise.colaberry.ai/try');
  });

  it('has exactly one h1 and exposes no admin route', () => {
    expect((html().match(/<h1/g) || []).length).toBe(1);
    expect(html()).not.toMatch(/\/admin\b/);
  });

  it('is a v6 page; /try is not', () => {
    expect(isV6Ported('/free-workspace')).toBe(true);
    expect(isV6Ported('/try')).toBe(false);
  });
});

/* ------------------------------------------------------------------ honesty and copy -- */

describe('the boundary is stated, never invented', () => {
  it('names exactly the two evidenced paid categories and sends people to live pricing', () => {
    const text = textOf(html());
    expect(PAID_BOUNDARIES).toHaveLength(2);
    PAID_BOUNDARIES.forEach((b) => expect(text).toContain(b.title));
    expect(html()).toContain('href="/pricing"');
  });

  it('builds no free-vs-paid feature matrix and renders no price', () => {
    const h = html();
    expect(h).not.toContain('<table');
    expect(textOf(h)).not.toContain('Included in free');
    expect(textOf(h)).not.toMatch(/\$\s?[\d,]/);
    ['$149', '$199', '4,500', '1,788'].forEach((p) => expect(textOf(h)).not.toContain(p));
  });

  it('warns that the workspace opens on sample data and states what the account includes', () => {
    const text = textOf(html());
    expect(text).toContain(ARRIVAL_NOTE);
    FREE_INCLUDES.forEach((f) => expect(text).toContain(f.title));
    expect(text).not.toContain('our customers');
    expect(text).not.toContain('case study');
  });

  it('tells nobody to click a sample name, and dates no forecast in the past', () => {
    const text = textOf(html());
    expect(text).not.toMatch(/Click (a name|anyone)/);
    expect(text).not.toMatch(/Real events/);
    expect(text).not.toMatch(/November 2026/);
  });

  it('renders no em or en dash and no emoji', () => {
    const text = textOf(html());
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}/u);
  });

  it('says the counted word only where live did (crumb, registry lead, the two buttons, two eyebrows)', () => {
    const hits = textOf(html()).match(/[^.:]*\bfree\b[^.:]*/gi) || [];
    expect(hits.length).toBe(6);
  });
});

describe('the V2 CTAs still lead to the real workspace', () => {
  const render = (el: React.ReactElement, path: string): string =>
    renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>);

  it('HomeV2 and PlatformV2 link to /try', () => {
    expect(render(<HomeV2 />, '/')).toContain('href="/try"');
    expect(render(<PlatformV2 />, '/platform')).toContain('href="/try"');
  });
});
