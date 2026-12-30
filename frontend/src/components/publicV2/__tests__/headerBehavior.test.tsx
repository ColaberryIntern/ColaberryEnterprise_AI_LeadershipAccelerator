/**
 * The header's behavior (WS1.3, a port of Aleem's site.js): the phone menu, Escape on a wide
 * menu, and the stuck bar / reading line / back-to-top ring. Driven against the real
 * PublicHeaderV2 markup, so a renamed data- attribute fails here.
 */
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import PublicHeaderV2 from '../PublicHeaderV2';
import useHeaderMenus, { isMenuOpen, setMenu } from '../behavior/useHeaderMenus';
import useScrollChrome, { place, readFraction } from '../behavior/useScrollChrome';
import { sharedListenerCount } from '../behavior/sharedListener';

// Tell React this is a test environment that wraps updates in act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let go: (to: string) => void = () => undefined;

function Page(): React.ReactElement {
  useHeaderMenus();
  useScrollChrome();
  go = useNavigate();
  return (
    <div className="lp-page">
      <PublicHeaderV2 />
      <a className="lp-top" href="#top" data-top="">top</a>
    </div>
  );
}

function mount(): { unmount: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(<MemoryRouter initialEntries={['/']}><Page /></MemoryRouter>); });
  return { unmount: () => { act(() => { root.unmount(); }); host.remove(); } };
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const toggle = () => q<HTMLButtonElement>('[data-menu-toggle]');
const sheet = () => q<HTMLElement>('#site-menu');
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const escape = (el: Element) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

beforeEach(() => {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(() => Promise.reject(new Error('offline')));
});

describe('phone menu ([data-menu-toggle] opens #site-menu, as site.js setMenu)', () => {
  it('opens and closes: aria-expanded, the label, the sheet and header.is-open', () => {
    const v = mount();
    expect(sheet().hidden).toBe(true);
    click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().getAttribute('aria-label')).toBe('Close menu');
    expect(sheet().hidden).toBe(false);
    expect(q('header').classList.contains('is-open')).toBe(true);
    click(toggle());
    expect(sheet().hidden).toBe(true);
    expect(toggle().getAttribute('aria-label')).toBe('Open menu');
    expect(q('header').classList.contains('is-open')).toBe(false);
    v.unmount();
  });

  it('Escape closes it and returns focus to the toggle', () => {
    const v = mount();
    click(toggle());
    const link = sheet().querySelector('a') as HTMLAnchorElement;
    link.focus();
    escape(link);
    expect(sheet().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
    v.unmount();
  });

  it('a route change closes it', () => {
    const v = mount();
    click(toggle());
    expect(isMenuOpen(document)).toBe(true);
    act(() => { go('/services'); });
    expect(isMenuOpen(document)).toBe(false);
    expect(sheet().hidden).toBe(true);
    v.unmount();
  });

  it('choosing a link in it, or a tap on the dimmed page, closes it', () => {
    const v = mount();
    click(toggle());
    click(sheet().querySelector('a')!);
    expect(isMenuOpen(document)).toBe(false);
    click(toggle());
    click(q('header'));
    expect(isMenuOpen(document)).toBe(false);
    v.unmount();
  });

  it('the theme button inside the sheet does not close it', () => {
    const v = mount();
    click(toggle());
    click(sheet().querySelector('[data-theme-toggle]')!);
    expect(isMenuOpen(document)).toBe(true);
    v.unmount();
  });

  it('boundary: phone menu markup renders and opens at 280 px', () => {
    const before = window.innerWidth;
    (window as unknown as { innerWidth: number }).innerWidth = 280;
    act(() => { window.dispatchEvent(new Event('resize')); });
    const v = mount();
    expect(toggle().getAttribute('aria-controls')).toBe('site-menu');
    expect(sheet().querySelectorAll('a').length).toBeGreaterThan(5);
    click(toggle());
    expect(sheet().hidden).toBe(false);
    v.unmount();
    (window as unknown as { innerWidth: number }).innerWidth = before;
  });

  it('idempotency: opening a menu twice leaves exactly one visible panel, and two mounts toggle once', () => {
    const v = mount();
    click(toggle());
    act(() => { setMenu(document, true); });
    expect(document.querySelectorAll('.lp-if[data-if="menuOpen"]:not([hidden])')).toHaveLength(1);
    v.unmount();
    const a = mount();
    const b = mount();
    expect(sharedListenerCount('ent6-menu-click')).toBe(2);
    click(document.querySelectorAll('[data-menu-toggle]')[0]);
    expect(isMenuOpen(document)).toBe(true);
    expect(document.querySelectorAll('.lp-if[data-if="menuOpen"]:not([hidden])')).toHaveLength(2); // one per mounted header
    b.unmount();
    a.unmount();
    expect(sharedListenerCount('ent6-menu-click')).toBe(0);
  });
});

describe('wide menus (.lp-navitem): Escape, as site.js', () => {
  it('Escape closes an open mega menu and returns focus to its trigger', () => {
    const v = mount();
    const item = q('.lp-navitem');
    const trigger = item.querySelector('.b-nav__link') as HTMLElement;
    const inner = item.querySelector('.c-mega a') as HTMLElement;
    inner.focus();
    escape(inner);
    expect(item.classList.contains('is-shut')).toBe(true);
    expect(document.activeElement).toBe(trigger);
    // is-shut lasts until focus leaves the item
    act(() => { trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: inner })); });
    expect(item.classList.contains('is-shut')).toBe(true);
    act(() => { trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body })); });
    expect(item.classList.contains('is-shut')).toBe(false);
    v.unmount();
  });

  it('is-shut clears when the pointer leaves the item, and on a route change', () => {
    const v = mount();
    const item = q('.lp-navitem');
    escape(item.querySelector('.b-nav__link')!);
    act(() => { item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })); });
    expect(item.classList.contains('is-shut')).toBe(false);
    escape(item.querySelector('.b-nav__link')!);
    act(() => { go('/proof'); });
    expect(document.querySelector('.lp-navitem.is-shut')).toBeNull();
    v.unmount();
  });
});

describe('scroll chrome (site.js place())', () => {
  const setScroll = (y: number, height: number, viewport: number) => {
    (window as unknown as { scrollY: number }).scrollY = y;
    (window as unknown as { innerHeight: number }).innerHeight = viewport;
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: height });
  };
  afterEach(() => setScroll(0, 0, 768));

  it('header.is-stuck past 8px, --read along the bar, and back to top after 80% of a screen', () => {
    const v = mount();
    setScroll(8, 3000, 1000);
    place(document, window);
    expect(q('header').classList.contains('is-stuck')).toBe(false);
    setScroll(1000, 3000, 1000);
    place(document, window);
    expect(q('header').classList.contains('is-stuck')).toBe(true);
    expect(q('header').style.getPropertyValue('--read')).toBe('0.5000');
    expect(q('[data-top]').classList.contains('is-on')).toBe(true);
    expect(q('[data-top]').style.getPropertyValue('--read')).toBe('0.5000');
    v.unmount();
  });

  it('throttles to one update per frame from a passive listener', () => {
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const v = mount();
    act(() => { window.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('scroll')); });
    expect(raf).toHaveBeenCalledTimes(1);
    v.unmount();
    raf.mockRestore();
  });

  it('idempotency: mounting twice registers one scroll listener', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const a = mount();
    const b = mount();
    const scrolls = add.mock.calls.filter(([type]) => type === 'scroll');
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0][2]).toEqual({ passive: true });
    b.unmount();
    a.unmount();
    expect(sharedListenerCount('ent6-scroll')).toBe(0);
    add.mockRestore();
  });

  it('boundary: a page shorter than the window reads 0, and the fraction never passes 1', () => {
    expect(readFraction(0, 500, 800)).toBe('0');
    expect(readFraction(5000, 3000, 1000)).toBe('1.0000');
    expect(readFraction(-20, 3000, 1000)).toBe('0.0000');
  });
});
