import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import EnterpriseClientDemoCard, { ClientDemo, ClientBusinessAccount } from '../EnterpriseClientDemoCard';

const base: ClientDemo = { state: 'waiting', message: 'Plain words here.', commandCenterUrl: null, demoUrl: null, linkExpiresAt: null };
const html = (over: Partial<ClientDemo>) => renderToStaticMarkup(<EnterpriseClientDemoCard demo={{ ...base, ...over }} />);

describe('EnterpriseClientDemoCard', () => {
  it.each([
    ['no_interview', 'Waiting for the interview'],
    ['waiting', 'Not started yet'],
    ['refused', 'Not started'],
    ['planning', 'Planning'],
    ['building', 'Building'],
    ['failed', 'Failed'],
    ['unknown', 'Unknown'],
  ] as Array<[ClientDemo['state'], string]>)('%s shows "%s", the reason, and no buttons', (state, label) => {
    const h = html({ state });
    expect(h).toContain(label);
    expect(h).toContain('Plain words here.');
    expect(h).not.toContain('<a ');
  });

  it('ready shows both buttons and when the links stop working', () => {
    const h = html({ state: 'ready', commandCenterUrl: 'https://x.test/cc/', demoUrl: 'https://x.test/cc/demo/', linkExpiresAt: '2026-11-26T02:00:00Z' });
    expect(h).toContain('href="https://x.test/cc/"');
    expect(h).toContain('href="https://x.test/cc/demo/"');
    expect(h).toContain('Open Command Center');
    expect(h).toContain('Mgmt Demo');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h).toContain('Nov 25, 8:00 PM CT');
  });

  it('a Command Center without a demo shows one button', () => {
    const h = html({ state: 'ready', commandCenterUrl: 'https://x.test/cc/' });
    expect(h).not.toContain('Mgmt Demo');
    expect(h).not.toContain('Open product demo');
  });

  /*
   * Ali, 2026-12-13: "Instead of 'Open demo' it should be Mgmt Demo."
   *
   * The three buttons name three different surfaces, and the old labels made two of them read
   * as the same kind of thing: "Open demo" and "Open product demo" differ by one word, and the
   * one a client sees was the longer of the two. Each label is pinned here BY NAME rather than
   * by count, because a rename that collapses two of them into one string is exactly the defect
   * a count-based test waves through.
   */
  it('each surface carries its own name, and no label is a prefix of another', () => {
    const h = html({
      state: 'ready', commandCenterUrl: 'https://x.test/cc/', demoUrl: 'https://x.test/cc/demo/',
      productDemoUrl: 'https://x.test/cc/product-demo/',
    });
    expect(h).toContain('Open Command Center');
    expect(h).toContain('Mgmt Demo');
    expect(h).toContain('Open product demo');
    expect(h).not.toContain('Open demo');
    const labels = ['Open Command Center', 'Mgmt Demo', 'Open product demo'];
    for (const a of labels) {
      for (const b of labels) {
        if (a !== b) expect(b.startsWith(a)).toBe(false);
      }
    }
  });

  it('2026-12-11: a build that made the product demo shows all three', () => {
    const h = html({
      state: 'ready', commandCenterUrl: 'https://x.test/cc/', demoUrl: 'https://x.test/cc/demo/',
      productDemoUrl: 'https://x.test/cc/product-demo/', linkExpiresAt: '2026-11-26T02:00:00Z',
    });
    expect(h).toContain('Open Command Center');
    expect(h).toContain('href="https://x.test/cc/demo/"');
    expect(h).toContain('href="https://x.test/cc/product-demo/"');
    expect(h).toContain('Open product demo');
  });

  it('W41: a linked business account shows its link, name, people and status', () => {
    const acct: ClientBusinessAccount = { id: 'org-1', name: 'Acme Co', status: 'active', members: 2, adminUrl: '/admin/business-accounts/org-1' };
    const h = renderToStaticMarkup(<MemoryRouter><EnterpriseClientDemoCard demo={base} businessAccount={acct} /></MemoryRouter>);
    expect(h).toContain('href="/admin/business-accounts/org-1"');
    expect(h).toContain('Business account');
    expect(h).toContain('Acme Co');
    expect(h).toContain('2 people');
  });

  it('W41: one person reads as person, not people', () => {
    const acct: ClientBusinessAccount = { id: 'org-1', name: 'Acme Co', status: 'active', members: 1, adminUrl: '/admin/business-accounts/org-1' };
    expect(renderToStaticMarkup(<MemoryRouter><EnterpriseClientDemoCard demo={base} businessAccount={acct} /></MemoryRouter>)).toContain('1 person');
  });

  it('W41: no account yet says so, with no link', () => {
    const h = html({});
    expect(h).toContain('No business account linked');
    expect(h).not.toContain('/admin/business-accounts');
  });

  it('EI2.1: "See their screen" sits beside a linked business account, and only there', () => {
    const acct: ClientBusinessAccount = { id: 'o1', name: 'Middlesex Glass', status: 'active', members: 2, adminUrl: '/admin/orgs/o1' };
    const page = (props: Record<string, unknown>) => renderToStaticMarkup(<MemoryRouter><EnterpriseClientDemoCard demo={base} {...props} /></MemoryRouter>);
    expect(page({ businessAccount: acct, clientId: 'c1' })).toContain('See their screen');
    expect(page({ businessAccount: null, clientId: 'c1' })).not.toContain('See their screen');
    expect(page({ businessAccount: acct })).not.toContain('See their screen');
  });

  /*
   * 2026-12-14: a fourth surface, the narrated walkthrough. Same rule as the three above: it
   * gets its own name, and its absence is SAID rather than left as a missing button, because
   * an engagement with no walkthrough should be visible from the admin page and not discovered
   * by a client who sees no Watch button on their own.
   */
  it('shows Watch walkthrough when there is one, with its own label', () => {
    const h = html({
      state: 'ready', commandCenterUrl: 'https://x.test/cc/', demoUrl: 'https://x.test/cc/demo/',
      productDemoUrl: 'https://x.test/cc/product-demo/', walkthroughVideoUrl: 'https://x.test/cc/walkthrough/',
    });
    expect(h).toContain('Watch walkthrough');
    expect(h).toContain('href="https://x.test/cc/walkthrough/"');
    expect(h).not.toContain('No walkthrough video on this engagement yet');
    for (const other of ['Open Command Center', 'Mgmt Demo', 'Open product demo']) {
      expect('Watch walkthrough'.startsWith(other)).toBe(false);
      expect(other.startsWith('Watch walkthrough')).toBe(false);
    }
  });

  it('says plainly when a READY engagement has no walkthrough', () => {
    const h = html({
      state: 'ready', commandCenterUrl: 'https://x.test/cc/', demoUrl: 'https://x.test/cc/demo/',
      productDemoUrl: 'https://x.test/cc/product-demo/',
    });
    expect(h).toContain('No walkthrough video on this engagement yet');
    expect(h).not.toContain('Watch walkthrough');
  });

  it('does not nag about a missing walkthrough while the build is still running', () => {
    expect(html({ state: 'building' })).not.toContain('No walkthrough video on this engagement yet');
    expect(html({ state: 'failed' })).not.toContain('No walkthrough video on this engagement yet');
  });

  it('shows the walkthrough even if it is the only surface with a link', () => {
    const h = html({ state: 'ready', walkthroughVideoUrl: 'https://x.test/cc/walkthrough/' });
    expect(h).toContain('href="https://x.test/cc/walkthrough/"');
  });

  it('renders nothing without demo data', () => {
    expect(renderToStaticMarkup(<EnterpriseClientDemoCard demo={null} />)).toBe('');
  });
});
