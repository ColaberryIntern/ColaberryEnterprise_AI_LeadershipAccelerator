/**
 * The first screen: stack(), smooth(), intro() and board() from Aleem's src/js/showcase/main.js.
 * His logic, timings and class hooks are unchanged. The only edits: listeners, classes and the
 * ticker callback go through the run (so a route change takes them back), Lenis is destroyed on
 * route change, the SplitText is reverted, and the run's batch() replaces his module-level one.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';
/*! lenis 1.3 | The MIT License | Copyright (c) 2024 darkroom.engineering | https://github.com/darkroomengineering/lenis */
/* lenis ships no license comment in its dist, so the minifier has nothing to keep; the line above is
   its notice (MIT requires it in copies), extracted by the build into the chunk's LICENSE.txt. */
import type { ShowcaseRun } from './showcaseEnv';
import { $, $$, mq, phone } from './showcaseQuery';

/* Hero card stack: the cards arrive from depth, lean toward the pointer, and separate as the page scrolls.
   The pointer also carries a soft light across the hero background. */
export function stack(run: ShowcaseRun, hero: HTMLElement): void {
  const fine = run.fine;
  const st = $('.lp-stack', hero);
  if (fine) run.on(hero, 'pointermove', (ev) => { const e = ev as PointerEvent; const r = hero.getBoundingClientRect(); hero.style.setProperty('--hx', (e.clientX - r.left) + 'px'); hero.style.setProperty('--hy', (e.clientY - r.top) + 'px'); }, { passive: true });
  if (!st || !st.getClientRects().length) return;
  const cards = $$('.lp-stack__card', st), tilt = $('.lp-stack__tilt', st), bar = $('.lp-stack__bar i', st);
  gsap.from(cards, { autoAlpha: 0, z: -320, y: 48, duration: 1.1, stagger: 0.12, delay: 0.2, ease: 'power3.out' });
  if (bar) gsap.from(bar, { scaleX: 0, transformOrigin: '0 50%', duration: 1.1, delay: 1.0, ease: 'power2.out' });
  gsap.to(cards, { yPercent: (i: number) => -18 - i * 16, ease: 'none', scrollTrigger: { trigger: hero, start: 'top top', end: () => '+=' + innerHeight * 0.9, scrub: 0.5 } });
  gsap.to(st, { autoAlpha: 0, ease: 'none', immediateRender: false, scrollTrigger: { trigger: hero, start: () => 'top+=' + innerHeight * 0.42 + ' top', end: () => '+=' + innerHeight * 0.4, scrub: true } });
  if (fine && tilt) {
    const rx = gsap.quickTo(tilt, 'rotationX', { duration: 0.9, ease: 'power3.out' }), ry = gsap.quickTo(tilt, 'rotationY', { duration: 0.9, ease: 'power3.out' });
    run.on(hero, 'pointermove', (ev) => { const e = ev as PointerEvent; const r = hero.getBoundingClientRect(); ry(-16 + ((e.clientX - r.left) / r.width - 0.5) * 12); rx(7 - ((e.clientY - r.top) / Math.min(r.height, innerHeight) - 0.5) * 9); }, { passive: true });
    run.on(hero, 'pointerleave', () => { ry(-16); rx(7); });
  }
}

/* Eased scrolling, mouse and trackpad only. The page still scrolls natively: keyboard, find-in-page and anchors work as before. */
export function smooth(run: ShowcaseRun): void {
  if (!run.fine || !mq('(min-width: 960px)')) return;
  const lenis = new Lenis({ lerp: 0.11, wheelMultiplier: 1, anchors: true });
  run.addClass(run.root, 'sc-smooth');
  lenis.on('scroll', ScrollTrigger.update);
  const raf = (t: number) => lenis.raf(t * 1000);
  gsap.ticker.add(raf);
  gsap.ticker.lagSmoothing(0);
  run.onDispose(() => {
    gsap.ticker.remove(raf);
    gsap.ticker.lagSmoothing(500, 33);   /* GSAP's default, which main.js never had to put back */
    lenis.destroy();
  });
}

export function intro(run: ShowcaseRun, hero: HTMLElement): void {
  const root = run.root;
  const inner = $('.b-section__inner', hero), title = $('.b-hero__title, h1', hero);
  if (!title) { run.addClass(root, 'sc-ready'); return; }
  const lead = title.nextElementSibling, side = $('.c-hero__aside', hero);
  /* inner pages: everything after the headline follows it, and the panel on the right rises in last */
  const parent = title.parentElement as HTMLElement;
  const after = title.classList.contains('c-hero__title') ? Array.from(parent.children).slice(Array.from(parent.children).indexOf(title) + 1) : (lead ? Array.from(lead.children) : []);
  /* small screens keep the light CSS entrance, so the headline never waits for this script */
  if (!mq('(min-width: 960px)')) { run.addClass(root, 'sc-ready'); return; }
  const split = SplitText.create(title, { type: 'words', wordsClass: 'sc-word' });
  run.onDispose(() => split.revert());
  run.addClass(root, 'sc-ready');
  gsap.timeline({ defaults: { ease: 'power3.out' } })
    .from(inner ? inner.firstElementChild : null, { y: 16, autoAlpha: 0, duration: 0.6 })
    .from(split.words, { yPercent: 80, rotate: 4, autoAlpha: 0, duration: 1, stagger: 0.055, ease: 'power4.out' }, 0.08)
    .from(after, { y: 28, autoAlpha: 0, duration: 0.8, stagger: 0.09 }, 0.55)
    .from(side ? [side] : [], { y: 40, autoAlpha: 0, scale: 0.96, duration: 0.9, ease: 'power4.out' }, 0.35);
}

export function board(run: ShowcaseRun, hero: HTMLElement): void {
  const inner = $('.b-section__inner', hero), panel = inner && $(':scope > [data-theme]', inner);
  if (!panel) return;
  gsap.from(panel, {
    scale: 0.9, rotateX: phone() ? 5 : 11, y: phone() ? 30 : 90, transformPerspective: 1400, transformOrigin: '50% 0%', ease: 'none',
    scrollTrigger: { trigger: panel, start: 'top 100%', end: 'top 38%', scrub: 0.6 },
  });
  const cards = $$('article', panel);
  if (cards.length) gsap.from(cards, { y: 36, autoAlpha: 0, duration: 0.8, stagger: 0.07, ease: 'power3.out', scrollTrigger: { trigger: panel, start: 'top 68%', once: true } });
  const fills = $$('.lp-fill', panel);
  if (fills.length) gsap.from(fills, { scaleX: 0, transformOrigin: '0 50%', duration: 1.2, stagger: 0.12, ease: 'power2.out', scrollTrigger: { trigger: panel, start: 'top 55%', once: true } });
  if (panel.nextElementSibling) run.batch(Array.from(panel.nextElementSibling.children));
}
