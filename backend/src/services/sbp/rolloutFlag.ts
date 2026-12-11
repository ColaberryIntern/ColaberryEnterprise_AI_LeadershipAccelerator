/**
 * The one parser for an SBP rollout setting.
 *
 * ── WHY THIS EXISTS NOW AND NOT EARLIER ──────────────────────────────────────
 *
 * `connectedDemoFlag` and `productDemoFlag` each carry their own copy of this
 * parse. Two copies is sometimes a coincidence; the three-surface flag would
 * have been the third, and CLAUDE.md's threshold for lifting shared logic is
 * exactly three. So it is lifted here rather than copied a third time.
 *
 * `productDemoFlag` (unmerged, so changing it risks nothing) and
 * `threeSurfaceFlag` both delegate to this. `connectedDemoFlag` deliberately
 * still holds its own copy: it gates 10 live student rows, and rewiring a
 * shipped gate to prove a point about duplication is a worse trade than one
 * remaining copy with a note on it. Fold it in when something else needs to
 * touch that file.
 *
 * ── THE VOCABULARY ───────────────────────────────────────────────────────────
 *
 *   'off' (or unset, empty, whitespace)  — nobody
 *   'all'                                — everybody
 *   '<id>,<id>,...'                      — only those enrollment ids
 *
 * Anything else is NOT a synonym for on. 'true', 'on', '1' and 'yes' all mean
 * off, because a rollout gate whose spelling can be guessed wrong in the
 * permissive direction is a gate that opens by accident.
 *
 * PURE. No I/O.
 */

/**
 * Is this build in scope for a rollout setting?
 *
 * Both arguments accept `undefined` and `null` on purpose. An unset env var is
 * `undefined`, a build with no enrollment is `null`, and both are ordinary
 * states rather than errors — so the signature says so instead of making every
 * caller cast.
 */
export function rolloutEnabledFor(
  enrollmentId: string | null | undefined,
  setting: string | null | undefined,
): boolean {
  const v = (setting || 'off').trim();
  if (v === 'off' || v === '') return false;
  if (v === 'all') return true;

  // A CSV of enrollment ids. A build with no enrollment can never match one,
  // which is why the null check comes after 'all' and not before it: 'all'
  // genuinely means all, including builds that have no enrollment yet.
  if (!enrollmentId) return false;
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(String(enrollmentId).trim());
}
