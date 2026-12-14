/**
 * W50 - /demo-pilot converts (Ali, 2026-12-09, Q1 A): a sample Command Center, then its demo, before any ask; the process
 * before the contact details, a privacy note by the button, funnel events with their source, and
 * redirects that keep the source tag.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    Navigate: ({ to, replace }: { to: string; replace?: boolean }) =>
      require('react').createElement('p', { 'data-to': to, 'data-replace': String(Boolean(replace)) }),
  };
});
import { DemoPilotV2 } from '../DemoPilotV2';
import { PRIVACY_POINTS, SAMPLE_DEMO_SRC } from '../DemoPilotTrust';
import { DEMO_PILOT_EVENTS, funnelProps } from '../demoPilotFunnel';
import RedirectKeepingQuery from '../../../components/publicV2/RedirectKeepingQuery';

const html = (): string =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={['/demo-pilot']}>
      <DemoPilotV2 />
    </MemoryRouter>,
  );
const textOf = (h: string): string => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

describe('W50: the sample demo comes before any ask (demo only since 2026-12-11)', () => {
  it('shows the sample demo before the form starts', () => {
    const h = html();
    const demo = h.indexOf(SAMPLE_DEMO_SRC);
    expect(demo).toBeGreaterThan(-1);
    expect(demo).toBeLessThan(h.indexOf('<form'));
  });

  it('says what the demo is, the way the client emails do, and never mentions a Command Center', () => {
    const t = textOf(html().split('What you get back')[1]?.split('<form')[0] || '');
    // 2026-12-13: the customer product demo, slide by slide (Ali: "show the Customer Demo").
    expect(t).toContain('the product we');
    expect(t).toContain('walkthrough of your finished application');
    expect(t).toContain('opens in presentation view');
    expect(t).toContain('signing in');
    expect(t).not.toMatch(/command center|working demo|watch it run/i);
    expect(html()).not.toContain('sample-command-center');
  });

  it('labels it as sample work made from public information, never as a client', () => {
    const t = textOf(html());
    expect(t).toContain('made from public information');
    expect(t).toContain('Sample data, not a client');
    expect(html()).toMatch(/alt="Product demo slide 1:[^"]*Sample data\./);
  });

  it('lets the visitor page through the slides', () => {
    const h = html();
    expect(h).toContain('Presentation view');
    expect(h).toContain('aria-label="Next slide"');
    expect(h).toContain('aria-label="Previous slide"');
    expect((h.match(/aria-label="Show slide \d"/g) || []).length).toBe(4);
  });

  it('states no figure in the sample captions', () => {
    const block = textOf(
      html().split('What you get back')[1]?.split('What happens after you send this')[0] || '',
    );
    expect(block.length).toBeGreaterThan(50);
    expect(block).not.toMatch(/\$\s?\d|\d+%/);
  });
});

describe('W50: the process first, contact details last', () => {
  it('asks for the process before the name, email and phone', () => {
    const h = html();
    const process = h.indexOf('name="process"');
    for (const contact of ['name="fullName"', 'name="email"', 'name="phone"']) {
      expect(process).toBeLessThan(h.indexOf(contact));
    }
    expect(h.indexOf('name="service"')).toBeLessThan(h.indexOf('name="email"'));
  });

  it('shows both parts, in order', () => {
    const t = textOf(html());
    expect(t.indexOf('Part 1 of 2 · Your process')).toBeGreaterThan(-1);
    expect(t.indexOf('Part 1 of 2')).toBeLessThan(t.indexOf('Part 2 of 2 · How we reach you'));
  });

  it('keeps every compliance rule: phone still required, consent still unticked and present', () => {
    const h = html();
    expect(h).toMatch(/id="dp-phone"[^>]*required/);
    expect(h).toContain('name="consentContact"');
    expect(h).toContain('name="callConsent"');
  });
});

describe('W50: the privacy note sits by the button', () => {
  it('renders every point, after the last field and before the submit button', () => {
    const h = html();
    const note = h.indexOf('What the interview needs');
    expect(note).toBeGreaterThan(h.indexOf('name="consentContact"'));
    expect(note).toBeLessThan(h.indexOf('type="submit"'));
    const t = textOf(h);
    for (const p of PRIVACY_POINTS) expect(t).toContain(p);
  });

  it('makes no claim the Claim Registry would have to back', () => {
    const t = PRIVACY_POINTS.join(' ').toLowerCase();
    for (const word of ['never train', 'certified', 'soc 2', 'hipaa', 'guarantee', 'free']) expect(t).not.toContain(word);
  });
});

describe('W50: funnel events', () => {
  it('names four events', () => {
    expect(Object.values(DEMO_PILOT_EVENTS)).toEqual(['demo_pilot_view', 'demo_pilot_start', 'demo_pilot_submit', 'demo_pilot_sample']);
  });

  it('carries the source, and calls a visit with no tag direct', () => {
    expect(funnelProps({ utmSource: 'linkedin', utmMedium: 'organic', utmCampaign: 'build-posts' }, { first_field: 'process' }))
      .toEqual({ utm_source: 'linkedin', utm_medium: 'organic', utm_campaign: 'build-posts', first_field: 'process' });
    expect(funnelProps({})).toEqual({ utm_source: 'direct', utm_medium: null, utm_campaign: null });
  });
});

describe('W50: redirects keep the source tag', () => {
  // <Navigate> only moves inside an effect, which a static render never runs, so the test reads
  // the target the redirect hands to it (the mocked Navigate below prints it).
  const land = (from: string): string =>
    renderToStaticMarkup(
      <MemoryRouter initialEntries={[from]}>
        <Routes>
          <Route path="/contact" element={<RedirectKeepingQuery to="/demo-pilot" />} />
        </Routes>
      </MemoryRouter>,
    );

  it('keeps the query string', () => {
    expect(land('/contact?segment=workforce&utm_source=roi')).toContain('data-to="/demo-pilot?segment=workforce&amp;utm_source=roi"');
  });

  it('works with no query string, and replaces rather than pushes', () => {
    const h = land('/contact');
    expect(h).toContain('data-to="/demo-pilot"');
    expect(h).toContain('data-replace="true"');
  });
});
