import { useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { SC_ON, SC_READY, motionAllowed, whenPageMounted } from './motionGate';

/**
 * Runs Aleem's showcase layer (./showcase, a port of his src/js/showcase/main.js) once per route,
 * after that route's page markup is in the DOM, and takes it all back before the next route.
 *
 *   mount        `sc-on` on <html> when motion is allowed (his head script). Reduced motion or
 *                data saver: no class, no chunk, nothing hidden, nothing animated.
 *   each route   wait for the page (a lazy page suspends first), then, only if the page has his
 *                `.lp-hero`, fetch the motion chunk and start it. A page without `.lp-hero` gets
 *                `sc-ready` and nothing else, which is what main.js init() does, so old V2 pages
 *                never download GSAP at all.
 *   route change stop(): every ScrollTrigger killed, SplitText reverted, Lenis destroyed, the
 *                WebGL context released, listeners and inserted nodes removed (see showcase.ts).
 *   unmount      `sc-on` and `sc-ready` come off <html>, so /admin and /portal are untouched.
 *
 * Failure path: the chunk failing to load (offline, a deploy replaced it) is caught, logged with
 * an error class, and `sc-ready` is set so the hero shows at once. The page keeps working; it
 * simply has no motion. No retry: the next route tries again, which is retry enough for an
 * optional layer.
 */

export interface ShowcaseModule { startShowcase: () => () => void }
export type LoadShowcase = () => Promise<ShowcaseModule>;

export const loadShowcase: LoadShowcase = () => import(/* webpackChunkName: "showcase-motion" */ './showcase');

function logLoadFailure(err: unknown): void {
  const name = err instanceof Error ? err.name : 'UnknownError';
  console.error(JSON.stringify({
    level: 'error', service: 'frontend', event: 'showcase_motion_load_failed', outcome: 'failure',
    error_class: name === 'Error' ? 'MotionModuleLoadError' : name,
    message: err instanceof Error ? err.message : String(err),
  }));
}

const noop = (): void => undefined;

/** One route's run. Returns its cleanup. Exported for tests; the hook is the only caller. */
export function runShowcaseForRoute(load: LoadShowcase, doc: Document = document): () => void {
  const root = doc.documentElement;
  if (!root.classList.contains(SC_ON)) return noop;
  root.classList.remove(SC_READY);           // the new page's hero waits for its own entrance (CSS failsafe: 2.5s)
  const markReady = () => root.classList.add(SC_READY);
  let cancelled = false;
  let stop: (() => void) | null = null;

  const start = () => {
    if (!doc.querySelector('.lp-hero')) { markReady(); return; }
    load().then((mod) => {
      if (cancelled) return;
      stop = mod.startShowcase();
    }).catch((err: unknown) => {
      if (cancelled) return;
      logLoadFailure(err);
      markReady();
    });
  };
  const cancelWait = whenPageMounted(doc, start, markReady);

  return () => {
    cancelled = true;
    cancelWait();
    if (stop) { stop(); stop = null; }
  };
}

export default function useShowcaseMotion(load: LoadShowcase = loadShowcase): void {
  const { pathname } = useLocation();

  // Before paint, so a hero never shows and then hides.
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (motionAllowed()) root.classList.add(SC_ON);
    return () => { root.classList.remove(SC_ON, SC_READY); };
  }, []);

  useEffect(() => runShowcaseForRoute(load), [pathname, load]);
}
