/**
 * governmentHeaderParity.test.ts -- the government page is a static file with
 * its OWN copy of the site chrome. Until 2026-11-16 that copy had drifted: a
 * different item order, a second "Talk to an Architect" button, the Colaberry
 * Training logo, and "Design proposal - not live" in the footer of a live page.
 *
 * Since WS1.2 (enterprise site v6) the copy is not hand-kept at all:
 * scripts/enterpriseV6/buildGovChrome.js renders the React header, footer and
 * sprite to static markup and splices it in. These tests render the same
 * components and require the page to match them exactly, so clicking
 * Government never lands a visitor on a different site.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import PublicHeaderV2, { V2_NAV } from '../PublicHeaderV2';
import PublicFooterV2 from '../PublicFooterV2';
import EnterpriseSprite from '../chrome/EnterpriseSprite';

const GOV = path.join(__dirname, '..', '..', '..', '..', 'public', 'government');
const html = fs.readFileSync(path.join(GOV, 'index.html'), 'utf8');
const block = (name: string): string => {
  const m = html.match(new RegExp(`<!-- ${name}: [^\\n]*-->\\n([\\s\\S]*?)\\n<!-- /${name} -->`));
  if (!m) throw new Error(`no ${name} block in government/index.html`);
  return m[1];
};
const header = block('v6-header');
const footer = block('v6-footer');
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/* The page is served at /government/, so render the React chrome there. */
const at = (el: React.ReactElement): string =>
  renderToStaticMarkup(React.createElement(MemoryRouter, { initialEntries: ['/government/'] }, el));

beforeAll(() => {
  /* The header fetches its menu data on mount; a static render never mounts, but be safe offline. */
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => Promise.reject(new Error('offline')));
});

describe('government page chrome IS the React chrome', () => {
  it('carries the sprite and header exactly as the React site renders them at /government/', () => {
    const react = at(React.createElement(React.Fragment, null, React.createElement(EnterpriseSprite), React.createElement(PublicHeaderV2)));
    expect(header).toBe(`<div class="ent6-chrome"><div class="lp-page">${react}</div></div>`);
  });

  it('carries the footer exactly as the React site renders it (the year is baked at generation)', () => {
    const react = at(React.createElement(PublicFooterV2));
    const year = (s: string): string => s.replace(/&copy; \d{4}|\u00a9 \d{4}/g, '(c) YEAR');
    expect(year(footer)).toBe(year(`<div class="ent6-chrome">${react}</div>`));
  });

  it('shows the same five places on the bar as V2_NAV, in order, plus Log in', () => {
    const bar = header.slice(header.indexOf('<span class="lp-navmain">'), header.indexOf('<a class="b-btn b-btn--sm"'));
    const items = [...bar.matchAll(/<a class="b-nav__link[^"]*"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => textOf(m[1]));
    expect(items).toEqual([...V2_NAV.map((i) => i.label), 'Log in']);
  });

  it('lights up "Who it\u2019s for", the menu Government lives in', () => {
    expect(header).toContain('<a class="b-nav__link" data-nav="who" aria-current="page" href="/enterprise">');
    expect((header.match(/aria-current="page"/g) || []).length).toBe(2); // the bar and the phone sheet
  });

  it('has one call to action, the demo pilot', () => {
    expect(header).not.toContain('Talk to an Architect');
    expect((header.match(/>Book a demo pilot</g) || []).length).toBe(3); // bar button, compact bar button, phone sheet
    expect((header.match(/href="\/demo-pilot">Book a demo pilot/g) || []).length).toBe(3);
  });

  it('draws the Colaberry Enterprise lockup from the sprite, not an image or the retired mark', () => {
    [header, footer].forEach((h) => {
      expect(h).toContain('class="b-lockup b-brand"');
      expect(h).toContain('<use href="#cb-word">');
      expect(h).not.toContain('data:image');
      expect(h).not.toContain('data-enterprise-mark');
      expect(h).not.toContain('/colaberry-logo-transparent.png');
    });
    expect(header).toContain('<symbol id="cb-word"');
  });

  it('links live paths only: no design-kit .html file names, no hard-coded host', () => {
    [header, footer].forEach((h) => {
      expect(h).not.toMatch(/href="[^"#]*\.html/);
      expect(h).not.toContain('enterprise.colaberry.ai');
    });
  });
});

describe('government page footer', () => {
  it('does not tell visitors to a live page that it is "not live"', () => {
    expect(html).not.toMatch(/Design proposal/);
    expect(html).not.toMatch(/not live/i);
  });

  it("keeps the page's own element rules off the v6 footer", () => {
    expect(html).not.toMatch(/(^|[}\n])footer\{/);
    expect(html).toContain(':is(h1,h2,h3,h4):not(.b-footer *){');
  });
});

describe('government page v6 stylesheet', () => {
  const css = fs.readFileSync(path.join(GOV, 'ent6-chrome.css'), 'utf8');

  it('is linked once from the page head', () => {
    expect((html.match(/<link rel="stylesheet" href="\/government\/ent6-chrome\.css">/g) || []).length).toBe(1);
    expect(html.indexOf('ent6-chrome.css')).toBeLessThan(html.indexOf('</head>'));
  });

  it('scopes every rule to the chrome wrappers, so the rest of the page keeps its own design', () => {
    const withoutAtBlocks = css.replace(/@(font-face|keyframes)[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
    const selectors = [...withoutAtBlocks.matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .map((m) => m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim())
      .filter((s) => s && !s.startsWith('@'));
    expect(selectors.length).toBeGreaterThan(500);
    /* split on top-level commas only; `:where(a, button)` is one selector */
    const split = (list: string): string[] => {
      const out: string[] = [];
      let depth = 0;
      let cur = '';
      for (const c of list) {
        if (c === '(' || c === '[') depth += 1;
        if (c === ')' || c === ']') depth -= 1;
        if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
      }
      return [...out, cur];
    };
    const bad = selectors.flatMap(split).map((s) => s.trim()).filter((s) => !s.includes('.ent6-chrome'));
    expect(bad).toEqual([]);
  });

  it('ships the fonts its @font-face rules point at, under its own family name', () => {
    const urls = [...css.matchAll(/url\("\.\/fonts\/([^"]+)"\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    urls.forEach((f) => expect(fs.existsSync(path.join(GOV, 'fonts', f))).toBe(true));
    expect(css).not.toMatch(/font-family:\s*"Roboto";/);
  });
});

describe('government page menu wiring', () => {
  it('fills the Who menu counts from the catalog it already loads, with no second request', () => {
    expect(html).toContain('if (window.gnFillGov) window.gnFillGov(payload);');
    expect((html.match(/fetch\('\/api\/public\/services/g) || []).length).toBe(1);
    expect(html).toContain("nav.querySelector('[data-mega=\"who\"]')");
  });

  it('fills the Proof menu from the case-study taxonomy, as the React header does', () => {
    expect(html).toContain("fetch('/api/public/case-study-taxonomy'");
    expect(html).toContain("nav.querySelector('[data-mega=\"proof\"]')");
    expect(html).toContain("rows(f.builtBy, 'built_by'");
  });

  it('applies ?family= after the catalog renders, so menu links land filtered', () => {
    const render = html.indexOf('GOV_RENDER();\n    window.gnCatalogReady = true;\n    if (window.gnApplyFamily) window.gnApplyFamily();');
    expect(render).toBeGreaterThan(-1);
    expect(html).toContain("new URLSearchParams(location.search).get('family')");
  });

  /* W27 (Ali, 2026-11-18: "Government navigation filters don't work"). The catalog
     usually resolved before the header script defined its hooks, so neither ran. */
  it('W27: catches up when the catalog finished first, whichever script wins', () => {
    expect(html).toContain('window.gnCatalog = payload;');
    const hooks = html.indexOf('window.gnApplyFamily = function');
    const catchUp = html.indexOf('if (window.gnCatalogReady) window.gnApplyFamily();');
    expect(hooks).toBeGreaterThan(-1);
    expect(catchUp).toBeGreaterThan(hooks);
    expect(html).toContain('if (window.gnCatalog) window.gnFillGov(window.gnCatalog);');
  });

  it('W27: applies a family picked from a link in place while on the page', () => {
    expect(html).toContain('a[href^="/government/?family="]');
    expect(html).toContain("history.pushState(null, '', a.getAttribute('href'));");
    expect(html).toContain("addEventListener('popstate'");
  });

  /* v6: the menu no longer lists every service (Aleem's Who menu links the page's sections),
     so the W27 rule now lives in the count: "Services with case studies" counts only services
     the filtered grid shows, as govServicesWithCases() does in the React header. */
  it('W27: offers only family chips the grid can fill, and counts only services the grid shows', () => {
    expect(html).toContain("GOV_FAMILIES.filter(function(f){return f==='All'||pub.some(function(x){return x.family===f})})");
    expect(html).toContain('cat.services.filter(function (x) { return x.caseStudies !== 0; }).length');
  });

  it('no longer references the retired header (#nav, gn-* menus)', () => {
    expect(html).not.toContain("getElementById('nav')");
    expect(html).not.toContain('class="gn-');
  });
});
