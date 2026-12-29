/**
 * Everything one run of Aleem's showcase layer leaves behind, recorded so it can be taken back.
 *
 * His src/js/showcase/main.js runs once per full page load, so it never needed to clean up. In
 * this single-page app it runs once per route, and the header, footer and <html> outlive every
 * route. So each listener, observer, ticker callback, timer, inserted node and class it adds goes
 * through this object, and dispose() removes all of them. GSAP tweens, ScrollTriggers and
 * SplitText are recorded by a gsap.context() in showcase.ts, not here.
 *
 * Failure modes handled: dispose() is safe to call twice, and a disposer that throws does not stop
 * the rest from running (each is isolated and the failure is logged with an error class).
 */

type Listener = (event: Event) => void;
type Disposer = () => void;

export interface MotionEnv {
  /** <html>, where sc-on, sc-ready and sc-smooth live. */
  readonly root: HTMLElement;
  /** Mouse or trackpad (main.js `fine`), measured at the start of the run. */
  readonly fine: boolean;
  /** True once dispose() has run; queued work checks it before doing anything. */
  readonly disposed: boolean;
  on(target: EventTarget, type: string, fn: Listener, opts?: AddEventListenerOptions): void;
  observe<T extends { disconnect(): void }>(observer: T): T;
  timeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  /** A node this run inserted; removed on dispose. */
  node<T extends ChildNode>(n: T): T;
  /** A class this run added; removed on dispose. */
  addClass(el: Element, cls: string): void;
  /** Anything else to undo, run in reverse order on dispose. */
  onDispose(fn: Disposer): void;
  dispose(): void;
}

/**
 * One run of the showcase: the env plus what showcase.ts adds once its gsap.context() exists.
 *   safe(fn)   wraps a callback that fires later (an observer, a scroll callback), so the tweens
 *              it creates are recorded by the context and reverted on route change.
 *   later(fn)  main.js's queue: set-up work done in small slices between frames.
 *   batch(els) main.js's batch(): hide the elements and rise them in as they come on screen.
 */
export interface ShowcaseRun extends MotionEnv {
  safe<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void;
  later(fn: () => void): void;
  batch(items: Element[]): void;
}

function logDisposeFailure(err: unknown): void {
  const errorClass = err instanceof Error ? err.name : 'UnknownError';
  console.error(JSON.stringify({
    level: 'error', service: 'frontend', event: 'showcase_motion_dispose_failed', outcome: 'failure',
    error_class: errorClass === 'Error' ? 'MotionDisposeError' : errorClass,
  }));
}

export function createMotionEnv(doc: Document = document, win: Window = window): MotionEnv {
  const undo: Disposer[] = [];
  const timers = new Set<number>();
  let disposed = false;
  const fine = typeof win.matchMedia === 'function' && win.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const env: MotionEnv = {
    root: doc.documentElement,
    fine,
    get disposed() { return disposed; },
    on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      undo.push(() => target.removeEventListener(type, fn, opts));
    },
    observe(observer) {
      undo.push(() => observer.disconnect());
      return observer;
    },
    timeout(fn, ms) {
      const id = win.setTimeout(() => { timers.delete(id); if (!disposed) fn(); }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      win.clearTimeout(id);
      timers.delete(id);
    },
    node(n) {
      undo.push(() => n.remove());
      return n;
    },
    addClass(el, cls) {
      if (el.classList.contains(cls)) return;
      el.classList.add(cls);
      undo.push(() => el.classList.remove(cls));
    },
    onDispose(fn) {
      undo.push(fn);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      timers.forEach((id) => win.clearTimeout(id));
      timers.clear();
      while (undo.length) {
        const fn = undo.pop() as Disposer;
        try { fn(); } catch (err) { logDisposeFailure(err); }
      }
    },
  };
  return env;
}
