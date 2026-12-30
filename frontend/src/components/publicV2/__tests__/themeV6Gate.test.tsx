/**
 * Dark only on pages already ported to v6 (WS1.3 follow-up). Every page body is still the V2
 * design until its own ticket ports it, and a V2 body under the dark theme is unreadable, so:
 *   - on a route not in V6_PORTED_ROUTES <html> is light whatever is saved or set on the device,
 *     the saved choice (ce-theme) is not overwritten, and every theme button is hidden;
 *   - on a ported route the WS1.3 theme applies unchanged;
 *   - client-side navigation between the two flips the theme before paint;
 *   - public/index.html's pre-paint script carries the same list and the same matching.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import useEnterpriseTheme from '../behavior/useEnterpriseTheme';
import { PUBLIC_THEME_KEY } from '../behavior/themeCore';
import { V6_PORTED_ROUTES, isV6Ported, routeMatches } from '../behavior/v6PortedRoutes';
import PublicHeaderV2 from '../PublicHeaderV2';

// Tell React this is a test environment that wraps updates in act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = document.documentElement;
const FRONTEND = path.join(__dirname, '..', '..', '..', '..');

let go: (to: string) => void = () => undefined;

function Shell({ routes, header }: { routes?: readonly string[]; header?: boolean }): React.ReactElement {
  useEnterpriseTheme(routes);
  go = useNavigate();
  return (
    <div className="lp-page">
      {header ? <PublicHeaderV2 /> : null}
      <button type="button" data-theme-toggle="" aria-pressed="false" id="page-toggle">t</button>
    </div>
  );
}

function mount(at: string, routes?: readonly string[], header = false): { unmount: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(<MemoryRouter initialEntries={[at]}><Shell routes={routes} header={header} /></MemoryRouter>); });
  return { unmount: () => { act(() => { root.unmount(); }); host.remove(); } };
}

function setDevice(dark: boolean): void {
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({
    matches: q.includes('prefers-color-scheme: dark') ? dark : false,
    media: q, addEventListener: () => undefined, removeEventListener: () => undefined,
  });
}

const toggles = () => Array.from(document.querySelectorAll<HTMLElement>('[data-theme-toggle]'));
const theme = () => html.getAttribute('data-theme');

beforeEach(() => {
  localStorage.clear();
  html.removeAttribute('data-theme');
  localStorage.setItem(PUBLIC_THEME_KEY, 'dark');
  setDevice(true);
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => Promise.reject(new Error('offline')));
});
afterEach(() => { jest.restoreAllMocks(); });

describe('route matching (isV6Ported)', () => {
  it('holds Home (WS1.6), Services with its three live slugs (WS2.1), How it works (WS2.2), Platform (WS2.3), Pricing (WS2.4), Free workspace (WS2.6), Demo pilot (WS2.7) and the book (WS2.8), nothing else yet', () => {
    expect(V6_PORTED_ROUTES).toEqual(['/', '/services', '/services/build', '/services/guide', '/services/train', '/how-it-works', '/platform', '/pricing', '/free-workspace', '/demo-pilot', '/book']);
    ['/', '/services', '/services/build', '/services/guide/', '/services/train', '/how-it-works', '/how-it-works/', '/platform', '/platform/', '/pricing', '/pricing/', '/free-workspace', '/free-workspace/', '/demo-pilot', '/demo-pilot/', '/book', '/book/']
      .forEach((p) => expect([p, isV6Ported(p)]).toEqual([p, true]));
    // Every other public page body is still V2 until its own ticket ports it; an unknown or
    // retired service slug renders the 404 page or a redirect, never a v6 body, so it stays light.
    // /try is the real workspace (ManagementPreviewPage), never a v6 page body.
    ['/proof', '/book/x', '/pricing/x', '/how-it-works/x', '/platform/x', '/free-workspace/x', '/demo-pilot/x', '/contact', '/lab', '/try', '/government/',
      '/services/unknown', '/services/claude-production-pilot', '/services/build/x']
      .forEach((p) => expect([p, isV6Ported(p)]).toEqual([p, false]));
  });

  it('matches exact pathnames, ignoring a trailing slash', () => {
    expect(isV6Ported('/', ['/'])).toBe(true);
    expect(isV6Ported('/services/', ['/services'])).toBe(true);
    expect(isV6Ported('/services', ['/services/'])).toBe(true);
    expect(isV6Ported('/services/ai', ['/services'])).toBe(false);
    expect(isV6Ported('/', ['/services'])).toBe(false);
    expect(isV6Ported('/Services', ['/services'])).toBe(false);
  });

  it('a :param segment matches exactly one non-empty segment', () => {
    expect(routeMatches('/stories/:slug', '/stories/acme')).toBe(true);
    expect(routeMatches('/stories/:slug', '/stories/acme/')).toBe(true);
    expect(routeMatches('/stories/:slug', '/stories')).toBe(false);
    expect(routeMatches('/stories/:slug', '/stories/')).toBe(false);
    expect(routeMatches('/stories/:slug', '/stories/a/b')).toBe(false);
  });
});

describe('a page not ported to v6: light only', () => {
  it('forces light with dark saved and the device dark, and does not overwrite the saved choice', () => {
    const v = mount('/proof');
    expect(theme()).toBe('light');
    expect(localStorage.getItem(PUBLIC_THEME_KEY)).toBe('dark');
    v.unmount();
  });

  it('hides every theme button: the header bar, the phone sheet and a page button', () => {
    const v = mount('/proof', undefined, true);
    const all = toggles();
    expect(all.length).toBe(3);
    all.forEach((b) => expect(b.hidden).toBe(true));
    v.unmount();
  });

  it('a click on a (hidden) theme button changes nothing', () => {
    const v = mount('/proof');
    act(() => { document.getElementById('page-toggle')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(theme()).toBe('light');
    expect(localStorage.getItem(PUBLIC_THEME_KEY)).toBe('dark');
    v.unmount();
  });
});

describe('a page ported to v6: the WS1.3 theme', () => {
  it('honors the saved dark choice and shows the theme buttons', () => {
    const v = mount('/', ['/'], true);
    expect(theme()).toBe('dark');
    toggles().forEach((b) => expect(b.hidden).toBe(false));
    v.unmount();
  });

  it('a pattern route (/stories/:slug) honors dark too', () => {
    const v = mount('/stories/acme', ['/stories/:slug']);
    expect(theme()).toBe('dark');
    v.unmount();
  });
});

describe('client-side navigation', () => {
  it('ported -> not ported -> ported flips the theme and the buttons, and keeps the saved choice', () => {
    const v = mount('/', ['/'], true);
    expect(theme()).toBe('dark');
    act(() => { go('/proof'); });
    expect(theme()).toBe('light');
    toggles().forEach((b) => expect(b.hidden).toBe(true));
    expect(localStorage.getItem(PUBLIC_THEME_KEY)).toBe('dark');
    act(() => { go('/'); });
    expect(theme()).toBe('dark');
    toggles().forEach((b) => expect(b.hidden).toBe(false));
    v.unmount();
  });

  it('a choice made on a ported page carries over once the visitor is back on one', () => {
    localStorage.setItem(PUBLIC_THEME_KEY, 'light');
    const v = mount('/', ['/']);
    act(() => { document.getElementById('page-toggle')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(theme()).toBe('dark');
    act(() => { go('/contact'); });
    expect(theme()).toBe('light');
    act(() => { go('/'); });
    expect(theme()).toBe('dark');
    v.unmount();
  });

  it('admin isolation still holds after a non-ported page: the prior data-theme comes back', () => {
    html.setAttribute('data-theme', 'dark');
    const v = mount('/proof');
    expect(theme()).toBe('light');
    v.unmount();
    expect(theme()).toBe('dark');
  });
});

describe('public/index.html pre-paint script uses the same list', () => {
  const page = fs.readFileSync(path.join(FRONTEND, 'public', 'index.html'), 'utf8');
  const boot = (): string => {
    const m = page.match(/<script>(try\{if\(!\/\^\\\/\(admin[\s\S]*?)<\/script>/);
    if (!m) throw new Error('boot script not found in public/index.html');
    return m[1];
  };
  const listIn = (code: string): string[] => {
    const m = code.match(/var R=(\[[^\]]*\]);/);
    if (!m) throw new Error('no `var R=[...]` list in the boot script');
    return JSON.parse(m[1]);
  };
  const runAt = (pathname: string, code: string): void => {
    window.history.replaceState(null, '', pathname);
    // eslint-disable-next-line no-new-func
    new Function(code)();
  };
  const withList = (routes: readonly string[]): string => boot().replace(/var R=\[[^\]]*\];/, () => `var R=${JSON.stringify(routes)};`);

  beforeEach(() => { html.removeAttribute('data-ce-boot'); });

  it('its list equals V6_PORTED_ROUTES', () => {
    expect(listIn(boot())).toEqual([...V6_PORTED_ROUTES]);
  });

  it('paints nothing dark on a page that is not ported, with dark saved', () => {
    runAt('/proof', boot());
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('paints Home dark before React with dark saved (Home is ported, WS1.6)', () => {
    runAt('/', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
  });

  it('paints Services and its three live slugs dark, never an unknown slug (WS2.1)', () => {
    ['/services', '/services/build', '/services/guide', '/services/train/'].forEach((p) => {
      runAt(p, boot());
      expect([p, html.getAttribute('data-ce-boot')]).toEqual([p, 'dark']);
      html.removeAttribute('data-ce-boot');
    });
    ['/services/unknown', '/services/embedded-ai-operations'].forEach((p) => {
      runAt(p, boot());
      expect([p, html.hasAttribute('data-ce-boot')]).toEqual([p, false]);
    });
  });

  it('paints How it works dark before React with dark saved (WS2.2)', () => {
    runAt('/how-it-works', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
  });

  it('paints Platform dark before React with dark saved (WS2.3)', () => {
    runAt('/platform', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
  });

  it('paints Pricing dark before React with dark saved (WS2.4)', () => {
    runAt('/pricing', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
  });

  it('paints Free workspace dark before React with dark saved (WS2.6), and never /try', () => {
    runAt('/free-workspace', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
    runAt('/try', boot());
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('paints Demo pilot dark before React with dark saved (WS2.7), never /contact or /lab (they only redirect)', () => {
    runAt('/demo-pilot', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
    ['/contact', '/lab'].forEach((p) => {
      runAt(p, boot());
      expect([p, html.hasAttribute('data-ce-boot')]).toEqual([p, false]);
    });
  });

  it('paints the book dark before React with dark saved (WS2.8), never /book/x', () => {
    runAt('/book', boot());
    expect(html.getAttribute('data-ce-boot')).toBe('dark');
    html.removeAttribute('data-ce-boot');
    runAt('/book/x', boot());
    expect(html.hasAttribute('data-ce-boot')).toBe(false);
  });

  it('never paints the admin or portal dark, with dark saved', () => {
    ['/admin/login', '/portal/login'].forEach((p) => {
      runAt(p, boot());
      expect([p, html.hasAttribute('data-ce-boot')]).toEqual([p, false]);
    });
  });

  const routes = ['/', '/services', '/stories/:slug'];
  it.each([
    '/', '/services', '/services/', '/services/ai', '/stories/acme', '/stories', '/stories/a/b', '/contact', '/admin', '/portal/x',
  ])('agrees with isV6Ported on %s', (p) => {
    runAt(p, withList(routes));
    const marked = html.getAttribute('data-ce-boot') === 'dark';
    const admin = /^\/(admin|portal|campus)(\/|$)/.test(p);
    expect(marked).toBe(!admin && isV6Ported(p, routes));
    html.removeAttribute('data-ce-boot');
  });
});
