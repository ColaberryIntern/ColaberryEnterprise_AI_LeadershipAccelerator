import { useEffect, useState } from 'react';

export interface RingBox { top: number; left: number; width: number; height: number }
const PAD = 6;
const EVERY_MS = 250;

/** The first of these test ids that is on the page. Names come only from tourStops.ts, never from a person. */
export function findTarget(targets: readonly string[]): HTMLElement | null {
  for (const t of targets) {
    const el = document.querySelector<HTMLElement>(`[data-testid="${t}"]`);
    if (el) return el;
  }
  return null;
}

/** The box to ring, cut to the sides of any box it scrolls sideways in: a wide table is laid out past what can be seen. */
export function ringBox(el: HTMLElement): RingBox {
  const r = el.getBoundingClientRect();
  let { left, right } = r;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (/auto|scroll|hidden|clip/.test(window.getComputedStyle(p).overflowX)) {
      const b = p.getBoundingClientRect();
      left = Math.max(left, b.left);
      right = Math.min(right, b.right);
    }
  }
  return { top: r.top - PAD, left: left - PAD, width: Math.max(0, right - left) + PAD * 2, height: r.height + PAD * 2 };
}

function scrollTo(el: HTMLElement): void {
  if (typeof el.scrollIntoView !== 'function') return;
  const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;
  // Always to the top: on a narrow screen the card covers the bottom. admissionsOps.css adds the gap above and the room to scroll.
  el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}

/**
 * Where to draw the ring, or null while the target is not on the page. Screens load their data after they open and
 * redraw as people use them, so this looks again every quarter second and on scroll. It scrolls to the target once,
 * the first time it is found for a given `key`, so it never pulls the page away from someone who is reading.
 * It only reads positions: it never clicks, focuses or changes anything on the screen.
 */
export function useTourRing(targets: readonly string[] | null, key: string): RingBox | null {
  const [box, setBox] = useState<RingBox | null>(null);
  // One string, so a new array with the same names does not restart the effect.
  const names = targets ? targets.join(' ') : '';
  useEffect(() => {
    setBox(null);
    if (!names) return undefined;
    let scrolled = false;
    const measure = () => {
      const el = findTarget(names.split(' '));
      if (!el) { setBox(null); return; }
      if (!scrolled) { scrolled = true; scrollTo(el); }
      const next = ringBox(el);
      setBox((b) => (b && b.top === next.top && b.left === next.left && b.width === next.width && b.height === next.height ? b : next));
    };
    measure();
    const timer = window.setInterval(measure, EVERY_MS);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => { window.clearInterval(timer); window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [names, key]);
  return box;
}
