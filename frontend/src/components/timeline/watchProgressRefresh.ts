/**
 * watchProgressRefresh — tells a feed that a card's watch progress moved while
 * the drawer was open, so the tile behind it is not left showing a stale label.
 *
 * THE BUG THIS CLOSES (reported on live 2026-12-10 by Swati Raman): "the card
 * behind the drawer only updates on reload. After closing the drawer at 12%,
 * the card still showed 'Not started - Watched 1%' until I refreshed." The
 * server was right and the drawer was right — `CardDetailBody` holds the
 * authoritative verdict every save returns. The tile belongs to a container
 * that fetched its feed once and was never told anything had changed.
 *
 * WHY A FLAG AND NOT A REFETCH ON EVERY CLOSE. A watch beat fires every 15
 * seconds of playback, and the containers' loaders are not cheap: Classroom's
 * `load()` fetches the feed, and Today's `loadAll()` fans out to six requests.
 * Refetching whenever a drawer closes would pay that price every time a student
 * opens a card and closes it again without watching anything. One refetch per
 * drawer visit that actually recorded progress is the right granularity.
 *
 * WHY THE MARK LIVES IN `runtimeApi` AND NOT IN THE DRAWER. Every surface that
 * saves watch time goes through `runtimeApi.watch` / `mediaWatch` — the drawer,
 * the inline tile, the ambient media players. Marking at the one call that knows
 * a save SUCCEEDED means no surface has to remember to, and a surface added
 * later inherits it. Marking in the drawer would have covered the drawer only.
 *
 * Deliberately not an event bus. `pointsFx` carries cross-component signals for
 * things with several unrelated listeners (a HUD, confetti, a feed). Here both
 * containers already own the drawer's `onClose`, so they call this directly;
 * a third global event would be indirection with no second subscriber.
 */

/** True when a watch save has succeeded and no feed has refetched since. */
let progressSaved = false;

/** Record that a watch beat was accepted by the server. Called by `runtimeApi`
 *  on a SUCCESSFUL save only — a rejected beat changed nothing to refetch. */
export function markWatchProgressSaved(): void {
  progressSaved = true;
}

/** Answer whether progress moved, and clear the flag. True at most once per
 *  save, so two containers cannot both refetch for the same beat and a close
 *  with no watching refetches nothing. */
export function consumeWatchProgressSaved(): boolean {
  const moved = progressSaved;
  progressSaved = false;
  return moved;
}

/**
 * Build the drawer's `onClose`. Always clears the open card; reloads the feed
 * only when a watch save happened while it was open.
 *
 * Kept as a function the containers call rather than inlined into each of them,
 * so the decision is testable on its own — the pattern this page already uses
 * for `railTileToPostCard`.
 */
export function closeCardAndRefresh(opts: { clear: () => void; reload: () => void }): () => void {
  return () => {
    opts.clear();
    if (consumeWatchProgressSaved()) opts.reload();
  };
}

/** Test seam: the flag is module state, so a test must be able to start clean. */
export function __resetWatchProgressRefreshForTests(): void {
  progressSaved = false;
}
