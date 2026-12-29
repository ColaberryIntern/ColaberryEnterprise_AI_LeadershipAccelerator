/**
 * The public theme (WS1.3, a port of Aleem's site.js "Theme"): device default, the saved choice
 * under his key, cross-fade where supported, and never leaving the public theme on the admin.
 * The suites below mount at '/' and mark '/' as ported to v6 (PORTED), because dark applies only
 * on ported pages; what happens on a page that is NOT ported is in themeV6Gate.test.tsx.
 * Plain react-dom, as the other publicV2 suites (no @testing-library/react in this app).
 */
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import useEnterpriseTheme, { BOOT_ATTR } from '../behavior/useEnterpriseTheme';
import { PUBLIC_THEME_KEY, readSavedTheme, resolveTheme, systemTheme, THEME_COLOR } from '../behavior/themeCore';
import { sharedListenerCount } from '../behavior/sharedListener';

// Tell React this is a test environment that wraps updates in act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const html = document.documentElement;

/** Mark '/' as ported so these suites exercise the full WS1.3 theme (see the header comment). */
const PORTED: readonly string[] = ['/'];

function Shell(): React.ReactElement {
  useEnterpriseTheme(PORTED);
  return (
    <div>
      <button type="button" data-theme-toggle="" aria-pressed="false" id="bar">t</button>
      <button type="button" data-theme-toggle="" aria-pressed="false" id="sheet">t</button>
    </div>
  );
}

function mount(): { unmount: () => void; host: HTMLElement } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(<MemoryRouter><Shell /></MemoryRouter>); });
  return { host, unmount: () => { act(() => { root.unmount(); }); host.remove(); } };
}

function setDevice(dark: boolean): void {
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({
    matches: q.includes('prefers-color-scheme: dark') ? dark : false,
    media: q, addEventListener: () => undefined, removeEventListener: () => undefined,
  });
}

const click = (id: string) => act(() => { document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

let meta: HTMLMetaElement;
beforeEach(() => {
  localStorage.clear();
  html.removeAttribute('data-theme');
  setDevice(false);
  meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#1a365d';
  document.head.appendChild(meta);
});
afterEach(() => {
  meta.remove();
  jest.restoreAllMocks();
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
});

describe('theme: device default, saved choice', () => {
  it('first visit follows the device setting', () => {
    setDevice(true);
    const v = mount();
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(document.getElementById('bar')!.getAttribute('aria-pressed')).toBe('true');
    expect(meta.content).toBe(THEME_COLOR.dark);
    v.unmount();
  });

  it('the toggle switches the theme, updates every button and the bar color, and persists across a remount', () => {
    const v = mount();
    expect(html.getAttribute('data-theme')).toBe('light');
    click('bar');
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(document.getElementById('sheet')!.getAttribute('aria-pressed')).toBe('true');
    expect(meta.content).toBe(THEME_COLOR.dark);
    expect(localStorage.getItem(PUBLIC_THEME_KEY)).toBe('dark');
    v.unmount();
    const again = mount();
    expect(html.getAttribute('data-theme')).toBe('dark');
    again.unmount();
  });

  it('a saved choice wins over the device setting', () => {
    localStorage.setItem(PUBLIC_THEME_KEY, 'light');
    setDevice(true);
    const v = mount();
    expect(html.getAttribute('data-theme')).toBe('light');
    v.unmount();
  });

  it('writes only its own key: the admin and portal theme keys are untouched', () => {
    localStorage.setItem('te-theme', 'light');
    const v = mount();
    click('bar');
    expect(Object.keys(localStorage)).toEqual(expect.arrayContaining([PUBLIC_THEME_KEY, 'te-theme']));
    expect(localStorage.getItem('te-theme')).toBe('light');
    v.unmount();
  });
});

describe('theme: failure and boundary paths', () => {
  it('storage that throws (blocked) falls back to the device theme, and the toggle still works', () => {
    setDevice(true);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const v = mount();
    expect(html.getAttribute('data-theme')).toBe('dark');
    click('bar');
    expect(html.getAttribute('data-theme')).toBe('light');
    v.unmount();
  });

  it('pure helpers: garbage in storage and a missing matchMedia resolve to light', () => {
    const bad = { getItem: () => 'purple', setItem: () => undefined };
    expect(readSavedTheme(bad)).toBeNull();
    expect(systemTheme(undefined)).toBe('light');
    expect(resolveTheme(null, undefined)).toBe('light');
  });

  it('cross-fades with a view transition when motion is allowed', () => {
    const vt = jest.fn((cb: () => void) => { cb(); });
    (document as unknown as { startViewTransition: unknown }).startViewTransition = vt;
    const v = mount();
    click('bar');
    expect(vt).toHaveBeenCalledTimes(1);
    expect(html.getAttribute('data-theme')).toBe('dark');
    v.unmount();
  });

  it('switches at once, with no view transition, under reduced motion', () => {
    (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({ matches: q.includes('reduce'), media: q });
    const vt = jest.fn();
    (document as unknown as { startViewTransition: unknown }).startViewTransition = vt;
    const v = mount();
    click('bar');
    expect(vt).not.toHaveBeenCalled();
    expect(html.getAttribute('data-theme')).toBe('dark');
    v.unmount();
  });
});

describe('theme: idempotency', () => {
  it('toggling twice returns the original theme', () => {
    const v = mount();
    const before = html.getAttribute('data-theme');
    click('bar');
    click('bar');
    expect(html.getAttribute('data-theme')).toBe(before);
    v.unmount();
  });

  it('two mounted layouts register one click listener, so one click switches once', () => {
    const a = mount();
    const b = mount();
    expect(sharedListenerCount('ent6-theme-click')).toBe(2);
    click('bar');
    expect(html.getAttribute('data-theme')).toBe('dark');
    b.unmount();
    a.unmount();
    expect(sharedListenerCount('ent6-theme-click')).toBe(0);
  });
});

describe('theme: admin isolation', () => {
  it.each([['dark'], ['light']])('after unmount, <html> data-theme is the admin value it had before (%s)', (adminTheme) => {
    html.setAttribute('data-theme', adminTheme);
    const v = mount();
    click('bar');
    v.unmount();
    expect(html.getAttribute('data-theme')).toBe(adminTheme);
    expect(meta.content).toBe('#1a365d');
  });

  it('after unmount, an absent data-theme is absent again', () => {
    const v = mount();
    click('bar');
    v.unmount();
    expect(html.hasAttribute('data-theme')).toBe(false);
  });

  it('removes the boot marker set by public/index.html once React has the theme', () => {
    html.setAttribute(BOOT_ATTR, 'dark');
    const v = mount();
    expect(html.hasAttribute(BOOT_ATTR)).toBe(false);
    v.unmount();
  });

  it('the click listener is gone after unmount: a stray toggle on the admin does nothing', () => {
    html.setAttribute('data-theme', 'light');
    const v = mount();
    v.unmount();
    const stray = document.createElement('button');
    stray.setAttribute('data-theme-toggle', '');
    document.body.appendChild(stray);
    act(() => { stray.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(html.getAttribute('data-theme')).toBe('light');
    stray.remove();
  });
});
