/**
 * shell.test.tsx — header and footer guarantees.
 *
 * Asserts the things the audit found missing or broken on the current site:
 * a skip link, Privacy/Terms in the footer, accessible menu semantics, and
 * governed footer copy that cannot smuggle an unverified claim.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import PublicHeaderV2, { V2_NAV } from '../PublicHeaderV2';
import PublicFooterV2 from '../PublicFooterV2';

const at = (path: string, el: React.ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter initialEntries={[path]}>{el}</MemoryRouter>);

const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

describe('PublicHeaderV2', () => {
  it('renders every primary nav item', () => {
    const html = at('/', <PublicHeaderV2 />);
    V2_NAV.forEach((item) => {
      expect(html).toContain(`href="${item.to}"`);
      expect(textOf(html)).toContain(item.label);
    });
  });

  it('exposes an accessible main navigation landmark and a log-in route', () => {
    const html = at('/', <PublicHeaderV2 />);
    expect(html).toContain('aria-label="Main"');
    expect(html).toContain('href="/portal/login"');
  });

  it('marks the active route with aria-current, on the bar and in the phone sheet', () => {
    const html = at('/platform', <PublicHeaderV2 />);
    expect((html.match(/data-nav="platform" aria-current="page"/g) || []).length).toBe(2);
    expect((html.match(/aria-current="page"/g) || []).length).toBe(2);
  });

  it('lights up the parent of a page that lives inside a menu', () => {
    expect(at('/how-it-works', <PublicHeaderV2 />)).toContain('data-nav="services" aria-current="page"');
    expect(at('/book', <PublicHeaderV2 />)).toContain('data-nav="proof" aria-current="page"');
    expect(at('/stories/some-record', <PublicHeaderV2 />)).toContain('data-nav="proof" aria-current="page"');
    expect(at('/higher-education', <PublicHeaderV2 />)).toContain('data-nav="who" aria-current="page"');
  });

  it('does not mark aria-current on an unrelated route', () => {
    expect(at('/contact', <PublicHeaderV2 />)).not.toContain('aria-current="page"');
  });

  it('wires the menu toggle to the sheet it controls, for screen readers', () => {
    const html = at('/', <PublicHeaderV2 />);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-controls="site-menu"[^>]*data-menu-toggle=""/);
    expect(html).toContain('id="site-menu"');
  });

  /*
      The CTA must live INSIDE the phone sheet rather than merely being hidden,
      because hiding it overflowed the bar at 390px.
  */
  it('keeps the primary CTA available inside the phone sheet, not merely hidden', () => {
    const html = at('/', <PublicHeaderV2 />);
    const sheet = html.slice(html.indexOf('id="site-menu"'));
    expect(sheet).toContain('Book a demo pilot');
  });

  it('offers exactly one primary call to action, pointing at the demo pilot', () => {
    const html = at('/', <PublicHeaderV2 />);
    // Aleem's bar: the full button, the compact bar button, and the one in the phone sheet.
    expect((html.match(/Book a demo pilot/g) || []).length).toBe(3);
    expect((html.match(/href="\/demo-pilot">Book a demo pilot/g) || []).length).toBe(3);
    expect(textOf(html)).not.toContain('Talk to an Architect');
    expect(textOf(html)).not.toContain('Explore the Platform');
  });

  it('accepts an overridden nav, so IA changes do not require editing markup', () => {
    const html = at('/', <PublicHeaderV2 navItems={[{ label: 'Only', to: '/only', key: 'platform', icon: 'i-dash', blurb: 'x' }]} />);
    expect(html).toContain('href="/only"');
    expect(textOf(html)).not.toContain('Proof');
  });
});

describe('PublicFooterV2', () => {
  /**
   * REWRITTEN IN 1.10. This previously asserted href="/privacy" and href="/terms".
   * Both assertions passed while both links 404'd — no such routes existed. The
   * test was checking that the words had been written, not that they led
   * anywhere, which is precisely the failure mode this suite exists to catch.
   *
   * Now: the data notice must exist and resolve, and Terms must be absent rather
   * than linked to nothing. See FooterLinkResolution in consentAndSeo.test.tsx
   * for the check that every footer destination is a declared route.
   */
  it('links a data notice that actually resolves, and claims no terms page', () => {
    const html = at('/', <PublicFooterV2 />);
    expect(html).toContain('href="/privacy"');
    expect(textOf(html)).toContain('What we collect');
    expect(html).not.toContain('href="/terms"');
  });

  it('renders the positioning line through the claims registry', () => {
    expect(textOf(at('/', <PublicFooterV2 />))).toContain(
      'Build the system. Build the people. Prove the capability.',
    );
  });

  it('renders the capability statement, not the unverified partner designation', () => {
    const text = textOf(at('/', <PublicFooterV2 />));
    expect(text).toContain('We build on Claude and Claude Code.');
    expect(text).not.toContain('Claude Code partner');
    expect(text).not.toContain('Anthropic / Claude Code');
  });

  it('never renders a blocked claim anywhere in the footer', () => {
    const text = textOf(at('/', <PublicFooterV2 />));
    ['5,000+', '10,000+', '$100M', 'Since 2012', '477%', '$1,788', '$4,500'].forEach((banned) => {
      expect(text).not.toContain(banned);
    });
  });

  /*
      Three service routes, not the five engagement names that were here before.
      The five old slugs still resolve (/services/:slug redirects them), but the
      footer is a map of what is on offer, and five labels pointing at three
      pages would tell a visitor there are five things to choose between.
  */
  it('links the three service routes, and the index', () => {
    const html = at('/', <PublicFooterV2 />);
    ['build', 'guide', 'train'].forEach((slug) =>
      expect(html).toContain(`/services/${slug}`),
    );
    expect(html).toContain('"/services"');
  });

  it('no longer advertises a retired engagement name', () => {
    const text = textOf(at('/', <PublicFooterV2 />));
    ['Opportunity Sprint', 'Production Pilot', 'Workforce Accelerator', 'Embedded AI Ops'].forEach(
      (gone) => expect(text).not.toContain(gone),
    );
  });

  it('shows the current year', () => {
    expect(textOf(at('/', <PublicFooterV2 />))).toContain(String(new Date().getFullYear()));
  });
});
