/**
 * inlinePlaybackSuspension — "an overlay is covering the feed, so stop the tiles
 * playing behind it."
 *
 * THE BUG. A media tile autoplays (muted video preview, or a podcast episode)
 * while it is in the viewport, and stops when scrolled away, so that only what
 * you are looking at plays. Opening a card broke that promise: the Open button
 * does call `setPlayingInline(false)`, but the viewport effect immediately set it
 * back, because the tile is still geometrically in the viewport behind the
 * drawer. Reported by the QA tester: a video keeps playing behind the open card.
 *
 * IntersectionObserver cannot see this on its own. It reports geometric
 * intersection with the viewport, and a fixed overlay on top does not change
 * that. "Is something covering me?" is not a question the tile can answer.
 *
 * WHY A STORE AND NOT A PROP. The obvious fix is a `suspended` prop threaded
 * from each drawer owner down to the tile. The tile is rendered by eight
 * containers and reached through TimelineFeed, and it is deliberately a pure
 * presentational component for that reason - see the routing note in
 * TimelineCard.tsx. Threading a prop would mean every container, and every
 * container added later, has to remember; one that forgets reintroduces this bug
 * silently, with nothing failing. The drawer is the thing that knows it is open,
 * so the drawer says so, once, and every tile anywhere hears it.
 *
 * A COUNTER, NOT A BOOLEAN. Overlays nest and overlap: a skill drawer can open
 * over the card drawer, and React StrictMode mounts effects twice in
 * development. With a boolean, the first unmount would unsuspend while another
 * overlay was still open. Each suspend hands back its own release function and
 * playback resumes only when the last one is released. Releasing twice is a
 * no-op, so a double cleanup cannot drive the count negative.
 */
import { useSyncExternalStore } from 'react';

let suspensions = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/**
 * Suspend inline tile playback for as long as the returned function is unused.
 * Call it from an overlay's mount effect and return the releaser as the effect's
 * cleanup.
 */
export function suspendInlinePlayback(): () => void {
  suspensions += 1;
  if (suspensions === 1) emit();
  let released = false;
  return function release(): void {
    if (released) return; // idempotent: a repeated cleanup must not go negative
    released = true;
    suspensions -= 1;
    if (suspensions === 0) emit();
  };
}

/** Is an overlay currently covering the feed? */
export function isInlinePlaybackSuspended(): boolean {
  return suspensions > 0;
}

export function subscribeInlinePlayback(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** React binding. Re-renders the caller when suspension starts or ends. */
export function useInlinePlaybackSuspended(): boolean {
  return useSyncExternalStore(
    subscribeInlinePlayback,
    isInlinePlaybackSuspended,
    // Server snapshot: nothing is suspended before hydration.
    () => false,
  );
}

/** Test-only reset, so one test's leaked suspension cannot fail the next. */
export function __resetInlinePlaybackSuspensionForTests(): void {
  suspensions = 0;
  emit();
}
