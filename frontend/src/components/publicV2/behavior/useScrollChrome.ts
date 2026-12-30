import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { shareListener } from './sharedListener';

/**
 * The header's shadow and reading line, and the back-to-top button's progress ring, ported from
 * Aleem's kit (src/js/site.js "Header: shadow once the page has moved", place()).
 *
 *   header.is-stuck     once the page has scrolled past 8px (the shadow and hairline)
 *   header --read       0 to 1, how far down the page; drives the reading line along the bar
 *   [data-top].is-on    the back-to-top button appears after 80% of the first screen
 *   [data-top] --read   the same 0 to 1, drives the ring around it
 *
 * One passive scroll listener for the whole document, throttled to one update per frame with
 * requestAnimationFrame. Elements are looked up on each update, so a header or button rendered
 * after mount (or replaced on navigation) is picked up without re-registering anything.
 */

export function readFraction(y: number, scrollHeight: number, viewport: number): string {
  const max = scrollHeight - viewport;
  return max > 0 ? Math.min(1, Math.max(0, y / max)).toFixed(4) : '0';
}

/** site.js place(). */
export function place(doc: Document, win: Window): void {
  const y = win.scrollY || 0;
  const read = readFraction(y, doc.documentElement.scrollHeight, win.innerHeight);
  doc.querySelectorAll<HTMLElement>('header').forEach((hd) => {
    if (!hd.querySelector('.b-nav')) return;
    hd.classList.toggle('is-stuck', y > 8);
    hd.style.setProperty('--read', read);
  });
  doc.querySelectorAll<HTMLElement>('[data-top]').forEach((up) => {
    up.classList.toggle('is-on', y > win.innerHeight * 0.8);
    up.style.setProperty('--read', read);
  });
}

let queued = false;

function onScroll(): void {
  if (queued) return;
  queued = true;
  window.requestAnimationFrame(() => { queued = false; place(document, window); });
}

export default function useScrollChrome(): void {
  const { pathname } = useLocation();

  useEffect(() => {
    const releaseScroll = shareListener('ent6-scroll', window, 'scroll', onScroll, { passive: true });
    // The page height changes with the window, which moves the reading line; same throttle.
    const releaseResize = shareListener('ent6-resize', window, 'resize', onScroll, { passive: true });
    return () => { releaseScroll(); releaseResize(); };
  }, []);

  // A new page has a new height (and the router may restore a scroll position).
  useEffect(() => { place(document, window); }, [pathname]);
}
