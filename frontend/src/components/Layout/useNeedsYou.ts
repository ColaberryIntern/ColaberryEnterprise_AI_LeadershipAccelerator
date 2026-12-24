import { createContext, useContext, useEffect, useState } from 'react';
import { fetchNeedsYou } from '../../services/needsYouApi';
import type { NeedsYouApiRow, NeedsYouView } from '../../adminOs/needsYou';

/** M0 A3: refresh every 60 seconds while the tab is visible. */
export const NEEDS_YOU_POLL_MS = 60_000;

/**
 * The Needs you counts for the admin shell (AN3.2). Loads at once, then every NEEDS_YOU_POLL_MS while the browser
 * tab is visible; a hidden tab stops polling and loads again the moment it is shown.
 *
 * Failure path: a failed load is logged and the last good rows stay on screen (a blip must not blank the group).
 * Before the first success the rows are null, which hides the group and every badge rather than showing zeros that
 * would read as "all clear". There is no retry beyond the next tick, which is the backoff: at most one call a minute.
 */
export function useNeedsYou(enabled = true): NeedsYouApiRow[] | null {
  const [rows, setRows] = useState<NeedsYouApiRow[] | null>(null);
  useEffect(() => {
    if (!enabled) { setRows(null); return undefined; }
    let live = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const load = () => {
      fetchNeedsYou()
        .then((r) => { if (live) setRows(r); })
        .catch((e: unknown) => {
          // eslint-disable-next-line no-console
          console.debug('[needs-you] load failed; keeping the last counts', e instanceof Error ? e.message : e);
        });
    };
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    const start = () => { if (timer) return; load(); timer = setInterval(load, NEEDS_YOU_POLL_MS); };
    const onVisibility = () => (document.visibilityState === 'hidden' ? stop() : start());
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { live = false; stop(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [enabled]);
  return rows;
}

/** One poll for the whole shell: AdminLayout provides the view, each hub's tab bar reads it (null outside the shell). */
export const NeedsYouContext = createContext<NeedsYouView | null>(null);
export const useNeedsYouView = (): NeedsYouView | null => useContext(NeedsYouContext);
