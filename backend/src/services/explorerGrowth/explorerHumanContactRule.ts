/**
 * Which pushed-back call pauses our outreach to that person for seven days.
 *
 * ── THE RULE, IN KES'S WORDS (email, 2026-11-29) ────────────────────────────
 *
 *   "Please pause your email only when reached is true and the caller is rose or taiwo.
 *    No-answers, voicemails and Cora's calls should not pause it."
 *
 * So a call pauses outreach when BOTH hold:
 *   - `reached` is true (a person actually spoke to them), and
 *   - `caller` is one of the humans, `rose` or `taiwo`.
 *
 * A Cora (`cora_ai`) call, a no-answer and a voicemail never pause it, whoever placed them.
 *
 * ── THE ONE EXCEPTION: A ROW THAT STATES NOTHING ────────────────────────────
 *
 * A row with `reached`, `call_outcome` AND `caller` all absent also pauses. That is the
 * contract as it stood before T207 added the three fields: the push carried only Rose's and
 * Taiwo's connected calls, so a bare timestamp IS a human reached call. Treating it as
 * non-pausing would silently return every pre-T207 contact to the queue on deploy.
 *
 * The exception is deliberately all-three-absent. A row that states ANY field is held to
 * Kes's rule in full, so `caller: 'rose'` with `reached` missing does not pause: it told us
 * who called and chose not to say the call connected.
 *
 * ── WHY THIS LIVES IN ONE PLACE ─────────────────────────────────────────────
 *
 * Two statements apply it: the live write in `explorerContactActivityService` (over incoming
 * rows) and the one-time backfill in `ensureExplorerGrowthSchema` (over the call already
 * stored on each profile). If they disagreed, a person's pause would depend on whether their
 * call arrived before or after the deploy. One builder, two column sets.
 */

/** The callers whose reached call pauses outreach. `cora_ai` is absent on purpose. */
export const PAUSING_CALLERS = ['rose', 'taiwo'] as const;

/**
 * The rule as a SQL boolean expression over three column references.
 *
 * The column references are trusted identifiers chosen by this codebase (never request input),
 * and the caller names are the constant list above, so nothing here is interpolated from
 * outside the trust boundary.
 */
export function pausesOutreachSql(cols: { reached: string; outcome: string; caller: string }): string {
  const humans = PAUSING_CALLERS.map((c) => `'${c}'`).join(', ');
  return `((${cols.reached} IS TRUE AND ${cols.caller} IN (${humans}))
        OR (${cols.reached} IS NULL AND ${cols.outcome} IS NULL AND ${cols.caller} IS NULL))`;
}

/**
 * Fill `last_human_reached_at` from the call already stored on each profile, by the same rule.
 *
 * Run at boot by `ensureExplorerGrowthSchema`, and exported so the integration suite runs the
 * exact statement rather than a copy. Idempotent: it only fills an empty column, so every boot
 * after the first finds nothing to do. Without it the deploy would lift the pause on everyone
 * Rose or Taiwo reached in the last seven days.
 *
 * It can only see the LATEST stored call. That is complete for every profile today because
 * Kes has held Cora's calls back from the push until this rule is live, so no stored call has
 * yet hidden an earlier human one.
 */
export const BACKFILL_LAST_HUMAN_REACHED_SQL = `UPDATE explorer_journey_profiles
    SET last_human_reached_at = last_contacted_at
  WHERE last_human_reached_at IS NULL
    AND last_contacted_at IS NOT NULL
    AND ${pausesOutreachSql({ reached: 'last_call_reached', outcome: 'last_call_outcome', caller: 'last_call_caller' })}`;
