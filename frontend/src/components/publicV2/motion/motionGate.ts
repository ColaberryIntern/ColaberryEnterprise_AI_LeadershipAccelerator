/**
 * When the showcase may run, and when the page it runs on is in the DOM.
 *
 * motionAllowed() is Aleem's head script (tools/build.py, `sc['init']`), unchanged in meaning:
 * motion only for `prefers-reduced-motion: no-preference` and never under data saver. Anything
 * that throws (an old browser, blocked APIs) means no motion.
 */

export const SC_ON = 'sc-on';
export const SC_READY = 'sc-ready';
/** On the Suspense fallback in PublicLayoutV2: the page chunk is still loading. */
export const PENDING_ATTR = 'data-ent6-pending';
/** Give up waiting for a page after this long; the page is then left as it is, fully visible. */
export const PAGE_WAIT_MS = 10000;

interface SaveDataNavigator { connection?: { saveData?: boolean } }

export function motionAllowed(win: Window = window): boolean {
  try {
    const nav = win.navigator as Navigator & SaveDataNavigator;
    return typeof win.matchMedia === 'function'
      && win.matchMedia('(prefers-reduced-motion: no-preference)').matches
      && !(nav.connection && nav.connection.saveData);
  } catch {
    return false;   // cannot tell: the still page is the safe answer
  }
}

/**
 * Calls `ready` once the routed page has replaced the Suspense fallback, or `timedOut` after
 * PAGE_WAIT_MS. Returns a cancel function. Never calls both, never calls either after cancel.
 * Called from a useEffect, so the page is usually there already; a lazy page chunk is the case
 * this waits for.
 */
export function whenPageMounted(doc: Document, ready: () => void, timedOut: () => void): () => void {
  let done = false;
  let observer: MutationObserver | null = null;
  const finish = (fn: () => void) => {
    if (done) return;
    done = true;
    if (observer) observer.disconnect();
    window.clearTimeout(timer);
    fn();
  };
  const pending = () => doc.querySelector(`[${PENDING_ATTR}]`) !== null;
  const timer = window.setTimeout(() => finish(timedOut), PAGE_WAIT_MS);
  if (!pending()) {
    // Next task, not now: lets React finish this commit (and StrictMode its double effect).
    const id = window.setTimeout(() => finish(ready), 0);
    return () => { window.clearTimeout(id); if (!done) { done = true; window.clearTimeout(timer); } };
  }
  observer = new MutationObserver(() => { if (!pending()) finish(ready); });
  observer.observe(doc.body, { childList: true, subtree: true });
  return () => { if (done) return; done = true; if (observer) observer.disconnect(); window.clearTimeout(timer); };
}
