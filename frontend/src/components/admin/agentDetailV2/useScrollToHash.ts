import { useEffect, useRef } from 'react';

/**
 * Scroll to `#<id>` once the section that carries it has rendered.
 *
 * The browser's own fragment jump cannot do this on the agent workspace: the page arrives through a
 * redirect, the tab is chosen after the agent loads, and the section itself waits on its own fetch,
 * so the element does not exist when the browser looks for it. `ready` is the caller saying "my
 * content is on the page now".
 *
 * Panels above it (the queue, upcoming, history) load on their own timers and can push the target
 * down after the first jump, so it jumps once more a moment later, but only if the reader has not
 * scrolled in between: it never fights a reader who has moved on.
 */
export function useScrollToHash(id: string, ready: boolean, settleMs = 800): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || window.location.hash !== `#${id}`) return undefined;
    done.current = true;
    const go = () => document.getElementById(id)?.scrollIntoView({ block: 'start' });
    go();
    const y = window.scrollY;
    const t = window.setTimeout(() => { if (window.scrollY === y) go(); }, settleMs);
    return () => window.clearTimeout(t);
  }, [id, ready, settleMs]);
}
