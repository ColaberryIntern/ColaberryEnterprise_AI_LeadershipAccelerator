/**
 * extras() and illustrations() from Aleem's src/js/showcase/main.js: reading progress, the book
 * section, the counting figures, the closing band, card tilt, magnetic buttons, and the drawn
 * illustrations. His logic, timings and class/id hooks are unchanged. Edits for running once per
 * route: the progress bar and listeners belong to the run, a counting figure gets its original
 * text back on route change (so a count cut short can never become the next run's target number),
 * and the hover redraw goes through run.safe().
 */
import { gsap } from 'gsap';
import type { ShowcaseRun } from './showcaseEnv';
import { $, $$ } from './showcaseQuery';

export function extras(run: ShowcaseRun): void {
  /* reading progress */
  const bar = run.node(document.createElement('div')); bar.className = 'sc-progress'; bar.setAttribute('aria-hidden', 'true'); document.body.append(bar);
  gsap.to(bar, { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: 0.3 } });

  /* the book: the dots arrive, then the two figures count up */
  const book = $('.lp-ill--book');
  if (book) {
    gsap.from($$('circle', book), { scale: 0, transformOrigin: '50% 50%', duration: 0.5, ease: 'back.out(2.2)', stagger: { each: 0.008, from: 'random' }, scrollTrigger: { trigger: book, start: 'top 72%', once: true } });
    gsap.to(book, { yPercent: -6, rotate: -2, ease: 'none', scrollTrigger: { trigger: book, start: 'top bottom', end: 'bottom top', scrub: 0.8 } });
  }
  $$('.b-figure__value').forEach((el) => {
    const m = (el.textContent || '').trim().match(/^(\d+)(%)$/); if (!m) return;
    /* the original child nodes, not just the text: React owns that text node and keeps writing to it */
    const original = Array.from(el.childNodes), styleAttr = el.getAttribute('style');
    run.onDispose(() => {
      el.replaceChildren(...original); el.removeAttribute('aria-hidden');
      if (styleAttr === null) el.removeAttribute('style'); else el.setAttribute('style', styleAttr);
    });
    const end = +m[1], box = { v: 0 }; el.style.minWidth = el.offsetWidth + 'px'; el.style.display = 'inline-block';
    gsap.to(box, { v: end, duration: 1.6, ease: 'power2.out', scrollTrigger: { trigger: el, start: 'top 98%', once: true },
      onStart: () => el.setAttribute('aria-hidden', 'true'), onUpdate: () => { el.textContent = Math.round(box.v) + m[2]; },
      onComplete: () => { el.textContent = end + m[2]; el.removeAttribute('aria-hidden'); } });
  });

  run.later(() => illustrations(run));

  const isle = $('section#book');
  if (isle) gsap.from(isle, { scale: 0.9, y: 80, ease: 'none', scrollTrigger: { trigger: isle, start: 'top 100%', end: 'top 50%', scrub: 0.6 } });

  /* closing band grows into place */
  $$('.b-section.lp-island').forEach((el) => gsap.from(el, { scale: 0.94, y: 60, ease: 'none', scrollTrigger: { trigger: el, start: 'top 100%', end: 'top 55%', scrub: 0.6 } }));
  const band = $('#start .b-section__inner');
  if (band) gsap.from(band, { scale: 0.92, y: 70, ease: 'none', scrollTrigger: { trigger: band, start: 'top 100%', end: 'top 55%', scrub: 0.6 } });

  if (!run.fine) return;
  /* pointer only: cards tilt and primary buttons pull toward the cursor */
  $$('.b-program').forEach((card) => {
    const rx = gsap.quickTo(card, 'rotationX', { duration: 0.5, ease: 'power3.out' }), ry = gsap.quickTo(card, 'rotationY', { duration: 0.5, ease: 'power3.out' });
    gsap.set(card, { transformPerspective: 900 });
    run.on(card, 'pointermove', (ev) => { const e = ev as PointerEvent; const r = card.getBoundingClientRect(); ry(((e.clientX - r.left) / r.width - 0.5) * 6); rx(-((e.clientY - r.top) / r.height - 0.5) * 6); });
    run.on(card, 'pointerleave', () => { rx(0); ry(0); });
  });
  $$('.lp-hero .b-btn--primary, #start .b-btn').forEach((btn) => {
    const x = gsap.quickTo(btn, 'x', { duration: 0.4, ease: 'power3.out' }), y = gsap.quickTo(btn, 'y', { duration: 0.4, ease: 'power3.out' });
    run.on(btn, 'pointermove', (ev) => { const e = ev as PointerEvent; const r = btn.getBoundingClientRect(); x((e.clientX - r.left - r.width / 2) * 0.28); y((e.clientY - r.top - r.height / 2) * 0.4); });
    run.on(btn, 'pointerleave', () => { x(0); y(0); });
  });
}

/* Illustrations explain their heading from the inside: strokes draw, parts arrive in the order of the idea. */
const drawable = (els: Element[]) => els.forEach((p) => { p.setAttribute('pathLength', '1000'); (p as SVGElement).style.strokeDasharray = '1000'; });
const POP = { scale: 0, transformOrigin: '50% 50%', duration: 0.26, ease: 'back.out(2)' };

export function illustrations(run: ShowcaseRun): void {
  /* "Not sure which one fits?": a start point, three routes, one chosen */
  const fork = $('.lp-ill--cell');
  if (fork) {
    const routes = $$('path.i-l', fork), chosen = $('path.i-la', fork);
    drawable(chosen ? routes.concat(chosen) : routes);
    gsap.timeline({ scrollTrigger: { trigger: fork, start: 'top 78%', once: true } })
      .from($('circle.i-k', fork), POP)
      .from(routes, { strokeDashoffset: 1000, duration: 0.7, stagger: 0.08, ease: 'power2.out' }, '<0.1')
      .from($$('circle.i-p', fork), { ...POP, stagger: 0.08 }, '-=0.35')
      .from(chosen, { strokeDashoffset: 1000, duration: 0.5, ease: 'power3.out' }, '-=0.15')
      .from($('circle.i-a', fork), POP, '-=0.1')
      .from($('path.i-lc', fork), { autoAlpha: 0, duration: 0.2 }, '-=0.05');
    const cell = fork.closest('.lp-cell');
    if (cell && run.fine) run.on(cell, 'pointerenter', run.safe(() => { gsap.fromTo(chosen, { strokeDashoffset: 1000 }, { strokeDashoffset: 0, duration: 0.4, ease: 'power3.out', overwrite: true }); }));
  }
  /* the Build tile: an application assembles itself, piece by piece, then is signed off */
  const app = $('.lp-ill--build');
  if (app && app.getClientRects().length) {
    const k = Array.from(app.children);                         /* 0 frame, 1-3 dots, 4-7 blocks, 8-10 lines, 11 berry, 12 check */
    gsap.timeline({ scrollTrigger: { trigger: app, start: 'top 98%', once: true } })
      .from(k.slice(0, 4), { autoAlpha: 0, duration: 0.3 })
      .from(k.slice(4, 8), { y: -12, autoAlpha: 0, duration: 0.32, stagger: 0.09, ease: 'power3.out' }, '-=0.1')
      .from(k.slice(8, 11), { scaleX: 0, transformOrigin: '0 50%', duration: 0.3, stagger: 0.06, ease: 'power3.out' }, '-=0.1')
      .from(k[11], POP)
      .from(k[12], { autoAlpha: 0, duration: 0.2 }, '-=0.05');
  }
  /* "Build. Guide. Train.": blocks stack, a route is walked, berries grow */
  const tiles = $('#services .lp-ill--head');
  if (tiles && tiles.getClientRects().length) {            /* hidden on small screens: nothing to set up */
    const k = Array.from(tiles.children);                      /* 0-2 tiles, 3-6 build, 7-10 guide, 11-15 train */
    drawable([k[7], k[15]].filter(Boolean));
    gsap.timeline({ scrollTrigger: { trigger: tiles, start: 'top 98%', once: true } })
      .from(k.slice(0, 3), { y: 14, autoAlpha: 0, duration: 0.4, stagger: 0.06, ease: 'power4.out' })
      .from(k.slice(3, 6), { y: -12, autoAlpha: 0, duration: 0.3, stagger: 0.09, ease: 'power3.out' }, '-=0.1')
      .from(k[6], POP, '-=0.05')
      .from(k[7], { strokeDashoffset: 1000, duration: 0.6, ease: 'power2.inOut' }, 0.35)
      .from(k.slice(8, 11), { ...POP, stagger: 0.16 }, 0.45)
      .from(k[11], { scaleX: 0, transformOrigin: '0 50%', duration: 0.3, ease: 'power3.out' }, 0.5)
      .from(k.slice(12, 15), { ...POP, stagger: 0.12 }, 0.6)
      .from(k[15], { strokeDashoffset: 1000, duration: 0.35, ease: 'power3.out' }, '-=0.05');
  }
}
