/**
 * headerMenus.test.tsx -- the enterprise site v6 header and footer (Aleem's kit,
 * src/partials/header.html and footer.html): the Colaberry Enterprise lockup,
 * five places on the bar, three wide menus that open on hover and keyboard
 * focus, every link a live path.
 *
 * Interaction is driven on plain react-dom (as HeroV8.test does):
 * `@testing-library/react` is not a dependency of this app.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import PublicHeaderV2, { V2_NAV } from '../PublicHeaderV2';
import PublicFooterV2 from '../PublicFooterV2';
import EnterpriseSprite, { SPRITE_IDS } from '../chrome/EnterpriseSprite';
import { SERVICES_MEGA } from '../navMenus';
import { NAV_MORE } from '../chrome/chromeNav';

const at = (path: string, el: React.ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>);

/** Link destinations (anchors only, not the sprite's <use href="#...">). */
const hrefsOf = (html: string): string[] =>
  (html.match(/<a\b[^>]*\bhref="([^"]+)"/g) || []).map((a) => a.replace(/.*\bhref="/, '').slice(0, -1).replace(/&amp;/g, '&'));

/* The menus fetch on mount; jsdom has no network. A rejected fetch is the
   real failure path, so it doubles as the "feed failed" case. */
const offline = jest.fn(() => Promise.reject(new Error('offline')));
beforeEach(() => {
  (global as unknown as { fetch: unknown }).fetch = offline;
});

describe('the logo is the Colaberry Enterprise lockup, not the Colaberry Training wordmark', () => {
  it('header and footer draw the b-brand lockup from the sprite: wordmark, "Enterprise" and the curve', () => {
    [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />)].forEach((html) => {
      expect(html).toContain('<a class="b-lockup b-brand" aria-label="Colaberry Enterprise, home" href="/">');
      expect(html).toContain('<use href="#cb-word">');
      expect(html).toContain('<use class="b-brand__tx" href="#cb-ent">');
      expect(html).toContain('class="b-brand__sw"');
    });
  });

  it('header and footer never reference the Colaberry Training logo image', () => {
    [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />), renderToStaticMarkup(<EnterpriseSprite />)].forEach((html) => {
      expect(html).not.toContain('/colaberry-logo-transparent.png');
      expect(html).not.toMatch(/colaberry-logo[^"]*\.png/);
      expect(html).not.toContain('data:image');
    });
  });

  it('no longer draws the retired cherry-pair lockup on the public site', () => {
    [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />)].forEach((html) => {
      expect(html).not.toContain('data-enterprise-mark');
      expect(html).not.toContain('cbv2-lockup');
    });
  });

  it('ships every sprite symbol the header and footer use, once', () => {
    const used = [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />)]
      .flatMap((html) => (html.match(/<use[^>]*href="#([^"]+)"/g) || []).map((u) => u.replace(/.*href="#/, '').replace(/"$/, '')));
    expect(used.length).toBeGreaterThan(10);
    used.forEach((id) => expect(SPRITE_IDS).toContain(id));
    ['cb-word', 'cb-ent', 'cb-mark'].forEach((id) => expect(SPRITE_IDS).toContain(id));
    expect(new Set(SPRITE_IDS).size).toBe(SPRITE_IDS.length);
  });
});

describe('the bar', () => {
  it('carries exactly the five places, in order (RULES 4.5)', () => {
    expect(V2_NAV.map((i) => i.label)).toEqual(['Services', 'Platform', 'Who it\u2019s for', 'Proof', 'Pricing']);
  });

  /* Start Free left the bar in S1; How it works, Government and the book moved into menus in v6. */
  it('keeps every other page inside a menu, never on the bar', () => {
    const bar = V2_NAV.map((i) => i.to);
    ['/try', '/how-it-works', '/government/', '/book', '/free-workspace'].forEach((to) => expect(bar).not.toContain(to));
    expect(NAV_MORE.map((m) => m.to)).toEqual(['/how-it-works', '/government/', '/book', '/free-workspace']);
  });

  it('gives Services, Who it is for and Proof a wide menu, Platform and Pricing none', () => {
    const html = at('/', <PublicHeaderV2 />);
    expect((html.match(/<span class="lp-navitem lp-navitem--wide">/g) || []).length).toBe(3);
    ['services', 'who', 'proof'].forEach((k) => expect(html).toContain(`data-mega="${k}"`));
    expect(V2_NAV.filter((i) => i.menu).map((i) => i.key)).toEqual(['services', 'who', 'proof']);
  });
});

describe('the menus render every item with a live path', () => {
  it('Services lists all six destinations and its lead', () => {
    const html = at('/', <PublicHeaderV2 />);
    const hrefs = hrefsOf(html);
    SERVICES_MEGA.columns.flatMap((c) => c.links).forEach((l) => {
      expect(hrefs).toContain(l.href);
      expect(html).toContain(`${l.label}<small>${l.description}</small>`);
    });
    expect(html).toContain('Compare the three side by side');
  });

  it('Who it is for lists the audiences and the government sections (static links to the static page)', () => {
    const hrefs = hrefsOf(at('/', <PublicHeaderV2 />));
    ['/enterprise', '/higher-education', '/workforce', '/ecosystem', '/government/', '/government/#gv-services',
      '/government/#gv-naics', '/government/#gv-process'].forEach((h) => expect(hrefs).toContain(h));
  });

  it('no header or footer link is a flat .html file name, an absolute https link to this site, or a /v2 path', () => {
    [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />)].forEach((html) => {
      hrefsOf(html).forEach((h) => {
        expect(h).not.toMatch(/\.html/);
        expect(h).not.toMatch(/^https?:/);
        expect(h.startsWith('/v2')).toBe(false);
      });
    });
  });

  it('the phone sheet lists the five places, the pages inside menus, Log in and the CTA', () => {
    const html = at('/', <PublicHeaderV2 />);
    const sheet = hrefsOf(html.slice(html.indexOf('id="site-menu"')));
    expect(sheet).toEqual([...V2_NAV.map((i) => i.to), ...NAV_MORE.map((m) => m.to), '/portal/login', '/demo-pilot']);
  });
});

describe('keyboard and assistive tech, as Aleem marks them up', () => {
  it('each menu trigger is a real, focusable link with its own page, and its panel sits beside it', () => {
    const html = at('/', <PublicHeaderV2 />);
    ['services', 'who', 'proof'].forEach((k) => {
      const item = V2_NAV.find((i) => i.key === k)!;
      // The panel opens on :focus-within, so tabbing onto the trigger opens it.
      expect(html).toMatch(new RegExp(`<span class="lp-navitem lp-navitem--wide"><a class="b-nav__link" data-nav="${k}" href="${item.to}">[\\s\\S]*?</a><div class="lp-fly c-mega" data-mega="${k}">`));
    });
  });

  it('every link in the chrome is reachable by Tab: nothing is taken out of the tab order', () => {
    [at('/', <PublicHeaderV2 />), at('/', <PublicFooterV2 />)].forEach((html) => {
      expect(html).not.toContain('tabindex="-1"');
      (html.match(/<a\b[^>]*>/g) || []).forEach((a) => expect(a).toMatch(/href="/));
    });
  });

  it('the theme switch and the phone menu toggle are buttons with their state announced', () => {
    const html = at('/', <PublicHeaderV2 />);
    // '/' is ported to v6 (WS1.6), so the theme switch shows there; on a route not ported yet it
    // renders hidden (themeV6Gate.test.tsx).
    expect(html).toContain('<button class="b-btn b-btn--ghost b-btn--icon lp-theme" type="button" aria-label="Dark theme" aria-pressed="false" data-theme-toggle="">');
    expect(at('/platform', <PublicHeaderV2 />)).toContain('<button class="b-btn b-btn--ghost b-btn--icon lp-theme" type="button" aria-label="Dark theme" aria-pressed="false" data-theme-toggle="" hidden="">');
    expect(html).toContain('<button class="b-btn b-btn--ghost b-btn--icon b-nav__menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="site-menu" data-menu-toggle="">');
    expect(html).toMatch(/<div class="lp-if" id="site-menu" data-if="menuOpen" hidden="">/);
    // Decorative icons stay out of the accessibility tree.
    (html.match(/<svg[^>]*>/g) || []).forEach((svg) => expect(svg).toContain('aria-hidden="true"'));
  });
});

describe('the menus, driven', () => {
  let host: HTMLDivElement;
  let root: Root;
  let where = '';

  function Spy(): null {
    where = useLocation().pathname;
    return null;
  }

  const mount = async (): Promise<void> => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <PublicHeaderV2 />
          <Spy />
        </MemoryRouter>,
      );
    });
  };
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('fills Proof and the Government column from the live feeds', async () => {
    (global as unknown as { fetch: unknown }).fetch = jest.fn((url: string) => {
      const body = String(url).includes('case-study-taxonomy')
        ? {
          surface: {},
          facets: {
            capabilities: [], stack: [], programs: [],
            industries: [{ slug: 'education', label: 'education', count: 13 }, { slug: 'staffing', label: 'staffing', count: 1 }],
            builtBy: [{ slug: 'colaberry_team', count: 15 }],
            verificationClasses: [{ slug: 'repository_verified', count: 21 }],
          },
        }
        : { families: ['AI'], services: [{ slug: 'a', name: 'A', family: 'AI', caseStudies: 2 }, { slug: 'b', name: 'B', family: 'AI', caseStudies: 0 }] };
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    });
    await mount();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const proof = host.querySelector('[data-mega="proof"]') as HTMLElement;
    expect(proof.querySelector('.c-mega__lead strong')?.textContent).toBe('21 published case studies');
    expect(proof.querySelector('a[href="/proof?industry=education"]')?.textContent).toBe('Education13');
    expect(proof.querySelector('a[href="/proof?built_by=colaberry_team"]')?.textContent).toBe('Colaberry team15');
    const who = host.querySelector('[data-mega="who"]') as HTMLElement;
    expect(who.querySelector('.c-mega__lead strong')?.textContent).toBe('2 government services');
    expect(who.querySelector('a[href="/government/#gv-services"] .c-mega__n')?.textContent).toBe('1');
  });

  it('still offers each menu its lead destination when the data feeds fail', async () => {
    await mount();
    expect(host.querySelector('[data-mega="proof"] a.c-mega__lead[href="/proof"]')).not.toBeNull();
    expect(host.querySelector('[data-mega="who"] a.c-mega__lead[href="/government/"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-mega="proof"] .c-mega__col')).toHaveLength(1);
  });

  it('navigates on the client and releases focus, so the menu just used does not stay open', async () => {
    await mount();
    const link = host.querySelector('[data-mega="services"] a[href="/how-it-works"]') as HTMLAnchorElement;
    link.focus();
    expect(document.activeElement).toBe(link);
    await act(async () => { link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
    expect(where).toBe('/how-it-works');
    expect(host.contains(document.activeElement)).toBe(false);
  });

  it('leaves the static government page to a full page load', async () => {
    await mount();
    const link = host.querySelector('[data-mega="who"] a.c-mega__lead') as HTMLAnchorElement;
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    // jsdom does not implement navigation; stop it at the document after the app has had its say.
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    await act(async () => { link.dispatchEvent(click); });
    expect(where).toBe('/');
  });
});
