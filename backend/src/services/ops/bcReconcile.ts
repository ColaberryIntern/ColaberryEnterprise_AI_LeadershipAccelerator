/**
 * Pure decision logic for the bcSyncService completion-reconcile pass (Layer 2).
 *
 * Kept free of model / DB / network imports so it is unit-testable in isolation
 * (importing bcSyncService pulls in the full Sequelize model graph, which the
 * jest config deliberately avoids type-checking). The DB + Basecamp I/O lives in
 * bcSyncService.reconcileCompletions; the *decision* lives here.
 */

export interface LiveTodoResult {
  ok: boolean;
  completed?: boolean;
  notFound?: boolean;
  /** Basecamp's own status for the to-do: 'active' | 'trashed' | 'archived'. */
  status?: string;
}

export type ReconcileAction = 'mark_completed' | 'mark_trashed' | 'mark_archived' | 'refresh' | 'skip';

// Detect a Basecamp 404 (todo trashed / deleted) from a bcGet error message.
// bcGet formats every failure as `BC GET <url> -> <status> <body>`, so we match
// the status position precisely - matching any "404" substring would false-
// positive on a todo id or URL that happens to contain 404.
export function is404(message: string | undefined | null): boolean {
  return /->\s*404\b/.test(String(message || ''));
}

/**
 * Given the live Basecamp result for a mirror row currently marked 'active',
 * decide what the reconcile pass should do:
 *   - completed = true          -> mark_completed (the fix: stop surfacing it)
 *   - status 'trashed'          -> mark_trashed   (in the Basecamp trash: 200, completed=false)
 *   - status 'archived'         -> mark_archived  (archived: 200, completed=false)
 *   - 404 (deleted / no access) -> mark_completed (no longer active)
 *   - still open                -> refresh        (bump last_synced_at, keep active)
 *   - transient / unknown err   -> skip           (retry a later tick; never mislabel)
 *
 * Why trashed/archived (CC-20261205-3e81): Basecamp answers a trashed to-do with 200,
 * completed=false and status 'trashed', not a 404. This pass read that as "still open", so
 * trashed rows stayed 'active' forever and the board counted them (34 rows on one test intake
 * list, 2026-12-05). The row takes Basecamp's own status word, as the feed sync already does.
 *
 * Conservative by construction: a row only leaves 'active' on a positive completed=true, a
 * positive trashed/archived status, or a 404. Any ambiguity leaves it active.
 */
export function reconcileAction(res: LiveTodoResult): ReconcileAction {
  if (res.ok) {
    if (res.completed) return 'mark_completed';
    if (res.status === 'trashed') return 'mark_trashed';
    if (res.status === 'archived') return 'mark_archived';
    return 'refresh';
  }
  if (res.notFound) return 'mark_completed';
  return 'skip';
}
