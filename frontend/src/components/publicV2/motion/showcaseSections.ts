/**
 * The page below the hero: band(), story(), book(), details(), backdrops(), sections() and the
 * reveal batch from Aleem's src/js/showcase/main.js. His logic, timings and class/id hooks are
 * unchanged. Edits for running once per route: listeners, inserted nodes and the visibility
 * observer belong to the run; callbacks that start tweens later go through run.safe() so the
 * route change reverts them; SplitText instances are reverted on route change.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import type { MotionEnv, ShowcaseRun } from './showcaseEnv';
import { $, $$ } from './showcaseQuery';

/* A band of large type before the services, pulled sideways by the scroll and leaning with its speed.
   The words are the departments named on the rollout board. It is decoration, so assistive technology skips it. */
export function band(run: ShowcaseRun): void {
  const services = $('#services'), hero = services && services.previousElementSibling;
  if (!hero || hero.getBoundingClientRect().bottom < innerHeight) return;     /* never insert above what is being read */
  const el = document.createElement('div'); el.className = 'sc-band'; el.setAttribute('aria-hidden', 'true');
  const words = $$('.lp-hero [data-theme] article h3').map((h) => (h.textContent || '').trim()).filter(Boolean).slice(0, 6);
  if (words.length < 3) return;
  const row = document.createElement('div'); row.className = 'sc-band__row';
  for (let i = 0; i < words.length * 2; i++) { const w = document.createElement('span'); w.dataset.w = words[i % words.length]; if (i % 2) w.className = 'is-line'; row.append(w, document.createElement('i')); }
  el.append(row); hero.after(run.node(el));
  gsap.fromTo(row, { xPercent: -4 }, { xPercent: -42, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  const lean = gsap.quickTo(row, 'skewX', { duration: 0.5, ease: 'power3.out' });
  ScrollTrigger.create({ trigger: el, start: 'top bottom', end: 'bottom top', onUpdate: (self) => lean(gsap.utils.clamp(-9, 9, self.getVelocity() / -260)), onLeave: () => lean(0), onLeaveBack: () => lean(0) });
}

/* How it works: the three steps are told one at a time. Where the section fits the screen it holds still while they arrive.
   The scroll only decides WHEN a step plays. Each step then plays on its own clock, so text never rests half-faded
   if the visitor stops scrolling in the middle. */
export function story(run: ShowcaseRun): void {
  const sec = $('#how'), ol = sec && $('ol', sec); if (!ol) return;
  const items = Array.from(ol.children) as HTMLElement[], n = items.length; if (n < 2) return;
  const row = Math.abs(items[0].offsetTop - items[1].offsetTop) < 4;
  const steps = items.map((li) => {
    const node = $('.lp-node', li), rest = Array.from(li.children).filter((c) => c !== node);
    const tl = gsap.timeline({ paused: true, defaults: { ease: 'power3.out' } });
    if (node) tl.from(node, { scale: 0.4, autoAlpha: 0, duration: 0.3, ease: 'back.out(2)' }, 0);
    tl.from(rest, { y: 28, autoAlpha: 0, duration: 0.5, stagger: 0.06 }, 0.06);
    return { tl, on: false };
  });
  /* The steps arrive one after another on their own clock as soon as the row is on screen. Nothing waits for more
     scrolling, so a visitor who stops here always sees all three. */
  ScrollTrigger.create({ trigger: ol, start: 'top 92%', once: true, onEnter: run.safe(() => {
    steps.forEach((st, i) => gsap.delayedCall(i * 0.2, () => { st.tl.play(); }));
    if (row) gsap.to(ol, { '--sp': 1, duration: 0.9, ease: 'power2.out' });
  }) });
}

/* The book arrives showing its back cover, turns round to its front, then leans toward the pointer.
   The button that turns it over is handled by site.js and a CSS class on an inner element, so the two never fight. */
export function book(run: ShowcaseRun): void {
  const el = $('[data-book]'), spin = el && $('.lp-book__spin', el); if (!el || !spin) return;
  let landed = false;
  gsap.from(spin, { rotationY: 190, y: 60, scale: 0.88, duration: 1.7, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 98%', once: true }, onComplete: () => { landed = true; } });
  gsap.fromTo(el, { y: 26 }, { y: -26, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  if (!run.fine) return;
  const cell = (el.closest('.lp-cell') || el) as HTMLElement;
  const ry = gsap.quickTo(spin, 'rotationY', { duration: 0.7, ease: 'power3.out' }), rx = gsap.quickTo(spin, 'rotationX', { duration: 0.7, ease: 'power3.out' });
  run.on(cell, 'pointermove', (ev) => { const e = ev as PointerEvent; if (!landed) return; const b = cell.getBoundingClientRect(); ry(((e.clientX - b.left) / b.width - 0.5) * 26); rx(((e.clientY - b.top) / b.height - 0.5) * -12); }, { passive: true });
  run.on(cell, 'pointerleave', () => { if (landed) { ry(0); rx(0); } });
}

/* Redesigned sections: the two growth routes draw themselves, and the proof ledger is read out row by row. */
export function details(): void {
  $$('.lp-chart').forEach((svg, n) => {
    const line = $('.c-line:not(.c-more)', svg), tl = gsap.timeline({ scrollTrigger: { trigger: svg, start: 'top 98%', once: true }, delay: n * 0.15 });
    gsap.set(line, { strokeDasharray: 1000 });
    tl.from(line, { strokeDashoffset: 1000, duration: 1.1, ease: 'power2.inOut' })
      .from($$('.c-dot', svg), { scale: 0, transformOrigin: '50% 50%', duration: 0.26, stagger: 0.2, ease: 'back.out(2.4)' }, 0.1)
      .from($('.c-area', svg), { autoAlpha: 0, duration: 0.6, ease: 'power2.out' }, 0.5)
      .from($('.c-more', svg), { autoAlpha: 0, duration: 0.3 }, 1.0);
  });
  const rows = $$('.lp-ledger > li');
  if (rows.length) gsap.from(rows, { y: 22, autoAlpha: 0, duration: 0.6, stagger: 0.12, ease: 'power4.out', scrollTrigger: { trigger: rows[0].parentElement, start: 'top 98%', once: true } });
  const ticket = $('.lp-ticket');
  if (ticket) gsap.from($$('.lp-ticket__list li, .lp-ticket__get', ticket), { x: 18, autoAlpha: 0, duration: 0.5, stagger: 0.09, ease: 'power4.out', scrollTrigger: { trigger: ticket, start: 'top 98%', once: true } });
}

/* Section backgrounds drift a little against the content as the page scrolls. Transform only, set through one custom property. */
export function backdrops(): void {
  $$('main > section').forEach((sec) => {
    if (sec.classList.contains('lp-hero')) return;
    gsap.fromTo(sec, { '--bgy': 36 }, { '--bgy': -36, ease: 'none', scrollTrigger: { trigger: sec, start: 'top bottom', end: 'bottom top', scrub: 0.6 } });
  });
}

/* Entrances are started by the browser's own visibility observer, as soon as any part of an element is on screen.
   It keeps working when the page changes height (an opened answer, a filtered list, a late image), so nothing can
   sit on screen waiting to appear. Elements that enter in the same frame arrive one after another.
   main.js keeps one observer for the page's life; here each run owns one, disconnected on route change. */
export function createBatch(env: MotionEnv, safe: ShowcaseRun['safe']): (items: Element[]) => void {
  let revealer: IntersectionObserver | null = null;
  const reveal = safe((entries: IntersectionObserverEntry[]) => {
    const els = entries.filter((e) => e.isIntersecting).map((e) => e.target); if (!els.length) return;
    els.forEach((el) => revealer?.unobserve(el));
    gsap.to(els, { y: 0, autoAlpha: 1, duration: 0.5, stagger: 0.05, ease: 'power4.out', overwrite: true, clearProps: 'transform' });
  });
  return (items) => {
    if (!items.length) return;
    if (!revealer) revealer = env.observe(new IntersectionObserver(reveal, { rootMargin: '0px 0px 4% 0px' }));
    gsap.set(items, { y: 20, autoAlpha: 0 });
    items.forEach((el) => revealer?.observe(el));
  };
}

export function sections(run: ShowcaseRun): void {
  $$('main section').forEach((sec) => run.later(() => {
    if (sec.classList.contains('lp-hero')) return;
    const inner = $('.b-section__inner', sec); if (!inner) return;
    const title = $('.b-section__title, .c-h2, .b-cta__title', sec), eyebrow = $('.b-eyebrow', sec);
    if (eyebrow) gsap.from(eyebrow, { x: -12, autoAlpha: 0, duration: 0.4, ease: 'power3.out', scrollTrigger: { trigger: eyebrow, start: 'top 98%', once: true } });
    /* panel-level headings arrive with the same move as section titles, as one piece (splitting them would change their height) */
    if (title && !title.classList.contains('b-section__title')) gsap.from(title, { y: 24, autoAlpha: 0, duration: 0.7, ease: 'power4.out', scrollTrigger: { trigger: title, start: 'top 98%', once: true } });
    else if (title) {
      const split = SplitText.create(title, {
        type: 'lines', linesClass: 'sc-line', autoSplit: true,
        onSplit: (self) => gsap.from(self.lines, { yPercent: 60, autoAlpha: 0, duration: 0.7, stagger: 0.07, ease: 'power4.out', scrollTrigger: { trigger: title, start: 'top 98%', once: true } }),
      });
      run.onDispose(() => split.revert());
    }
    Array.from(inner.children).forEach((block) => {
      if (title && block.contains(title)) {            /* the header row: lead and illustration follow the title */
        const rest = $$('.b-section__lead, .b-btn', block).filter((el) => !el.contains(title));
        if (rest.length) gsap.from(rest, { y: 16, autoAlpha: 0, duration: 0.5, delay: 0.15, stagger: 0.06, ease: 'power4.out', scrollTrigger: { trigger: block, start: 'top 98%', once: true } });
        return;
      }
      if (block.matches('#how ol, .lp-ledger')) return;
      const kids = Array.from(block.children), isGrid = getComputedStyle(block).display === 'grid' && kids.length > 1 && kids.length < 13;
      if (isGrid || block.classList.contains('b-programs')) run.batch(kids); else run.batch([block]);
    });
  }));
}
