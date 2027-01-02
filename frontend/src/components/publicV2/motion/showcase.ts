/**
 * Showcase layer: GSAP scroll choreography, depth for the hero card stack, a live contour-map
 * background in the hero (plain WebGL, no library) and eased scrolling for mouse users.
 * A port of Aleem's src/js/showcase/main.js (kit: colaberry-enterprise-site), split into
 * showcaseHero / showcaseAurora / showcaseSections / showcaseExtras so no file passes 500 lines.
 *
 * It only adds to the page that is already there. Without it (no script, reduced motion, data
 * saver, the chunk failed to load) the page reads and works exactly as before. Only opacity and
 * transform animate. Libraries come from npm and are bundled into this lazy chunk: no CDN and no
 * third-party requests.
 *
 * WHAT CHANGED FROM main.js, and why: main.js runs once per full page load and starts itself
 * from the bottom of the file. Here startShowcase() is called by useShowcaseMotion once per route
 * and returns stop(), which takes back everything the run did:
 *   - every tween, ScrollTrigger and SplitText made during the run (one gsap.context(); callbacks
 *     that fire later are wrapped with run.safe so their tweens are recorded too), reverted
 *   - ScrollTrigger.getAll().forEach(t => t.kill()) for anything that escaped the context
 *   - listeners, observers, timers, ticker callbacks, inserted nodes and classes (showcaseEnv)
 *   - Lenis destroyed, the WebGL context released, GSAP's lag smoothing put back
 * Nothing else about the choreography, its timings or its class/id hooks is changed.
 *
 * Failure modes handled: an exception anywhere in set-up is caught, logged with an error class,
 * the run is stopped and `sc-ready` is set so the hero is never left hidden. Not handled here:
 * the chunk failing to download, which useShowcaseMotion's loader catches.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { createMotionEnv, type ShowcaseRun } from './showcaseEnv';
import { $, mq, phone } from './showcaseQuery';
import { board, intro, smooth, stack } from './showcaseHero';
import { aurora } from './showcaseAurora';
import { backdrops, book, createBatch, details, sections, story } from './showcaseSections';
import { extras } from './showcaseExtras';

gsap.registerPlugin(ScrollTrigger, SplitText);

export type StopShowcase = () => void;

let activeStop: StopShowcase | null = null;

function logInitFailure(err: unknown): void {
  const name = err instanceof Error ? err.name : 'UnknownError';
  console.error(JSON.stringify({
    level: 'error', service: 'frontend', event: 'showcase_motion_init_failed', outcome: 'failure',
    error_class: name === 'Error' ? 'MotionInitError' : name,
    message: err instanceof Error ? err.message : String(err),
  }));
}

const idle = (fn: () => void, timeout: number): void => {
  if ('requestIdleCallback' in window) window.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, timeout === 200 ? 16 : 800);
};

/* One background idea: the stalk. A thin line runs down the left margin and draws with the page;
   a small berry marks the start of each section and fills when the line reaches it. Wide screens only. */

function init(run: ShowcaseRun): void {
  const hero = $('.lp-hero'); if (!hero) { run.addClass(run.root, 'sc-ready'); return; }
  /* set up in small slices between frames so the main thread is never held for long */
  const queue: Array<() => void> = [];
  run.later = (fn) => { queue.push(fn); };
  const next = (): void => {
    if (run.disposed) return;
    const fn = queue.shift(); if (!fn) { ScrollTrigger.refresh(true); return; }
    try { run.safe(fn)(); } catch (err) { logInitFailure(err); }     /* one broken piece never stops the rest */
    idle(next, 200);
  };
  smooth(run); intro(run, hero); stack(run, hero);
  if (phone()) { run.later(() => board(run, hero)); } else { board(run, hero); }      /* phones take it in smaller slices */
  run.later(() => aurora(run, hero)); sections(run); run.later(() => story(run)); run.later(() => book(run)); run.later(details); run.later(backdrops); run.later(() => extras(run)); next();
  /* refresh(true) waits until scrolling has stopped, so recalculating never moves a page that is being read */
  run.on(window, 'load', () => ScrollTrigger.refresh(true));
  /* the page can change height after load (answers open, lists filter): keep every scroll position current */
  let h = document.body.offsetHeight, t = 0;
  run.observe(new ResizeObserver(() => { const now = document.body.offsetHeight; if (Math.abs(now - h) < 4) return; h = now; run.clearTimeout(t); t = run.timeout(() => ScrollTrigger.refresh(true), 200); })).observe(document.body);   /* true: wait until scrolling has stopped */
}

/**
 * Start the showcase on the page that is in the DOM now. Returns stop(). Only one run is live at
 * a time: starting again stops the previous run first, so a route can never be set up twice.
 * Does nothing unless <html> has `sc-on` (set by useShowcaseMotion when motion is allowed),
 * exactly like main.js.
 */
export function startShowcase(): StopShowcase {
  if (activeStop) activeStop();
  const root = document.documentElement;
  if (!root.classList.contains('sc-on')) return () => undefined;

  const env = createMotionEnv();
  const ctx = gsap.context(() => undefined);
  const run = env as ShowcaseRun;
  run.safe = (fn) => (...args) => { if (!env.disposed) ctx.add(() => fn(...args)); };
  run.later = (fn) => { run.safe(fn)(); };
  run.batch = createBatch(env, run.safe);

  let stopped = false;
  const stop: StopShowcase = () => {
    if (stopped) return;
    stopped = true;
    ctx.revert();                                        // tweens, ScrollTriggers and SplitText of this run; inline styles back
    env.dispose();                                       // listeners, observers, ticker, Lenis, WebGL, nodes, classes
    ScrollTrigger.getAll().forEach((t) => t.kill());     // anything that escaped the context
    if (activeStop === stop) activeStop = null;
  };
  activeStop = stop;

  const safeInit = () => {
    if (env.disposed) return;
    try { ctx.add(() => init(run)); } catch (err) { logInitFailure(err); stop(); root.classList.add('sc-ready'); }
  };
  const fonts: Promise<unknown> = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  const go = () => { Promise.race([fonts, new Promise((r) => setTimeout(r, 1200))]).then(safeInit, safeInit); };
  /* Wide screens start at once, because the headline entrance is theirs. Small screens already have their
     headline on screen, so everything here waits until the page has loaded and the browser is idle. */
  if (mq('(min-width: 960px)')) go();
  else if (document.readyState === 'complete') idle(go, 3000);
  else env.on(window, 'load', () => idle(go, 3000), { once: true });
  return stop;
}
