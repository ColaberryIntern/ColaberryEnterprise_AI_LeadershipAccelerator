import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { ContactActivityRowInput } from '../../schemas/explorerContactActivitySchema';
import { pausesOutreachSql } from './explorerHumanContactRule';

/**
 * The writer `explorer_journey_profiles.last_contacted_at` never had.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * `reachOutCandidate` (explorerOutreachRanking.ts) drops anyone contacted in the last seven
 * days. It reads `GREATEST(p.last_human_reached_at, staff activity, Ali's personal outreach)`;
 * since the pause rule (2026-12-12) that first term is the last REACHED human call, not any call.
 * Measured on production 2026-11-17: `last_contacted_at` was set on 0 of 1080 profiles, staff
 * call/meeting/note rows in 30 days numbered 0, and 2 of the 192 in that night's pool carried
 * any contact timestamp at all. So the suppression had no working input.
 *
 * That was harmless while nothing acted on the queue. It stopped being harmless the moment Cora
 * began tagging contacts in GoHighLevel from the feed: Rose calls someone, logs it in GHL, our
 * side never learns, they stay in the pool, and the next night they are tagged again. The list
 * would never drain and the same ~119 people would be re-tagged forever.
 *
 * Kes Delele owns the GHL side and agreed (2026-11-17) to push the outcomes back. This is the
 * half that receives them.
 *
 * ── THE TWO COLUMNS NAMED `last_contacted_at` ───────────────────────────────
 *
 * This is the trap, and it is worth the paragraph.
 *
 *   explorer_journey_profiles.last_contacted_at   learner-side. THE SUPPRESSION READS THIS ONE.
 *   leads.last_contacted_at                       CRM-side. The queue does not read it at all.
 *
 * The model comment on the first one has said "Distinct from leads.last_contacted_at" since it
 * was created, and the incoming key is `ghl_contact_id`, which lives on `leads`. So the obvious
 * place to put the data is the column that does nothing. On production the CRM-side column is
 * set on 99 of 25,568 leads, most recently 22 June 2026, and on zero rows of the current pool -
 * writing there would have succeeded, reported success, and changed not one row of the queue.
 *
 * This service writes the learner-side column and only ever that one.
 *
 * ── FORWARD-ONLY, WHICH IS WHAT MAKES IT IDEMPOTENT ─────────────────────────
 *
 * A timestamp is written only when it is strictly newer than what is stored. There is no
 * sequence number, no dedupe table and no request id, and none is needed: replaying yesterday's
 * push writes nothing, pushing the same file twice writes nothing the second time, and a file
 * that arrives out of order cannot drag somebody's `last_contacted_at` backwards and return
 * them to the pool early. Monotonicity is the idempotency key.
 *
 * It also means a caller cannot UNDO a suppression through this route, deliberately or by
 * accident. Clearing a timestamp is not something an external system should be able to do, and
 * here it is not expressible rather than merely disallowed.
 *
 * ── THE THREE CALL FIELDS TRAVEL WITH THE TIMESTAMP (T207) ──────────────────
 *
 * `reached`, `call_outcome` and `caller` are written in the same statement as
 * `last_contacted_at`, from the same winning row, and never separately. Two consequences
 * follow, and both are deliberate rather than overlooked.
 *
 * 1. A NEWER CALL THAT STATES NOTHING CLEARS THE OLD VALUES. If the stored call was
 *    `reached` and a later call arrives with no outcome, the outcome becomes NULL. Keeping
 *    the old one would assert that the LATER call was reached, which nobody told us. NULL
 *    says "a call happened and we were not told how it went", which is true. The four
 *    columns describe one call, so they move together or the set is a lie.
 *
 * 2. A RE-PUSH OF AN ALREADY-STORED CALL FILLS AN EMPTY FIELD, AND ONLY AN EMPTY ONE. This
 *    reverses the original decision, and the reason is worth recording. Forward-only means
 *    equal timestamps write nothing, so when Kes added the three fields and re-sent calls we
 *    already held, her push reported `11 unchanged, 0 written` and stored nothing. That was
 *    correct behaviour and a useless outcome: a field added today can never reach a call
 *    stored yesterday, so the columns stay empty for exactly the recent calls the queue
 *    reads. The first draft argued this was bounded because new calls would carry the fields
 *    going forward; measured on production 2026-11-29, all 11 matched profiles had all three
 *    columns NULL, which is what a bounded problem looks like when the bound is "every row
 *    that already exists".
 *
 *    The fill is deliberately narrow, and each limit closes a way of being wrong:
 *
 *      - ONLY at an EQUAL timestamp. The stored row and the incoming row then describe the
 *        SAME call, so adding its caller is new information about that call. An older
 *        incoming row describes a DIFFERENT, earlier call and its outcome says nothing about
 *        the one we hold, so it is ignored.
 *      - ONLY into a NULL column. A stored value is never overwritten or flipped. Two
 *        statements about one call that disagree are a conflict, not an update, and the
 *        route is not the place to resolve it.
 *      - NEVER `last_contacted_at`. The timestamp is untouched, so this cannot move
 *        somebody's suppression in either direction. Point 1 above still governs the
 *        timestamp and everything that rides with it.
 *      - COUNTED SEPARATELY, as `enriched`. The original objection was that enriching at an
 *        equal timestamp would make `written` mean two things in one response, and that
 *        objection was right. `written` still means only "the timestamp moved forward".
 *
 *    Idempotency survives: NULL to a value is a one-way move, so a second identical push
 *    finds the columns already set, writes nothing, and reports `enriched: 0`.
 *
 * ── THE PAUSE READS A SEPARATE COLUMN: `last_human_reached_at` ──────────────
 *
 * Every row that reaches a profile still moves `last_contacted_at`, including a Cora call and
 * a no-answer: that column is "the latest call we heard about", nothing more. The seven-day
 * pause no longer reads it. Kes decided (2026-11-29) that only a REACHED call by Rose or
 * Taiwo pauses our outreach; the rule and its one exception live in
 * `explorerHumanContactRule.ts`.
 *
 * It needs its own column because the call fields above are LATEST VALUE ONLY. Rose reaches
 * somebody on Monday, Cora calls them on Wednesday: the stored call is now Cora's, and a
 * pause computed from it would lift two days early. `last_human_reached_at` moves forward
 * only on a pausing call, from any row in the batch (not just the winner), so a later
 * non-pausing call cannot erase an earlier human one. Same forward-only idempotency as the
 * timestamp itself.
 */

/**
 * The outcome of one push, in the shape the route returns to the caller.
 *
 * ── EVERY NUMBER DECLARES ITS UNIT, BECAUSE TWO UNITS ARE IN PLAY ───────────
 *
 * A `ghl_contact_id` and an Explorer profile are not the same thing and the mapping is not
 * one to one: production carries one contact id attached to two different leads, so a single
 * row the caller sent can legitimately move two profiles. An earlier draft of this interface
 * computed `unchanged` as `matched - written` across those two units, which would have gone
 * negative on exactly that row and been clamped to a plausible-looking zero.
 *
 * So the caller's side of the boundary is counted in CONTACT IDS, which is what it sent and
 * what it can act on, and our side is counted in PROFILES, which is what actually moved.
 */
export interface ContactActivityResult {
  /** Rows in the request after schema validation. */
  received: number;
  /** CONTACT IDS that reached at least one Explorer profile. */
  matched: number;
  /** CONTACT IDS that reached no Explorer profile. Expected, and not an error. */
  unmatched: number;
  /** PROFILES whose `last_contacted_at` actually moved forward. */
  written: number;
  /**
   * PROFILES that kept their stored timestamp but gained a call field that was empty.
   *
   * Separate from `written` on purpose: nobody's suppression moved, so a caller reading
   * `written` to mean "I changed who gets called" is still reading it correctly.
   */
  enriched: number;
  /**
   * PROFILES reached that did not change at all: a same-or-newer timestamp, and nothing empty
   * left to fill. A second identical replay is all of these.
   */
  unchanged: number;
  /** Rows refused because the timestamp was in the future. Never written. */
  rejected_future: number;
  /**
   * The ids that matched nothing, so the caller can see its own misses without another query.
   *
   * Capped, because the whole batch can legitimately miss and a 2000-element array in a response
   * body helps nobody. `unmatched` is always the true count; this list is a sample when it is
   * shorter than that.
   */
  unmatched_ghl_contact_ids: string[];
}

/** How many unmatched ids come back in the response. A sample, not the count - see above. */
export const UNMATCHED_SAMPLE_LIMIT = 100;

/**
 * How far ahead of `now` a timestamp may be before it is refused.
 *
 * Not zero. Two machines' clocks disagree by seconds, and a call logged at the moment the push
 * is built would be rejected by a strict comparison for no real reason. Five minutes absorbs
 * ordinary skew while still refusing a timestamp that is wrong by hours or by a year, which is
 * the failure that matters: a far-future value would suppress that person permanently, because
 * `last_contacted_at < NOW() - 7 days` can never become true again.
 */
export const FUTURE_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

interface UnmatchedRow {
  ghl_contact_id: string;
}

interface MatchedRow {
  ghl_contact_id: string;
}

interface ReachedRow {
  enrollment_id: string;
}

interface WrittenRow {
  enrollment_id: string;
}

/**
 * Both statements read their input from ONE json parameter rather than a bound array.
 *
 * Sequelize's array replacement expands to a Postgres array literal, and that has already taken
 * production down once in this repo when combined with `= ANY(:ids)`: the literal came out
 * malformed and the backend crash-looped. `jsonb_to_recordset` over a single string parameter
 * side-steps the whole mechanism, does the timestamp parsing in Postgres where the type is
 * `timestamptz`, and keeps the statement a fixed shape no matter how many rows arrive.
 */
const INCOMING_CTE = `
  WITH incoming AS (
    SELECT x.ghl_contact_id, x.ts, x.reached, x.call_outcome, x.caller
      FROM jsonb_to_recordset(CAST(:payload AS jsonb))
        AS x(ghl_contact_id text, ts timestamptz, reached boolean, call_outcome text, caller text)
  )
`;

/**
 * The one winning row per profile, shared by BOTH update statements.
 *
 * It is a module constant rather than written out twice because the two statements have to
 * agree about which row wins: the forward-only write stores that row's values, and the
 * enrichment fills empty columns from the same row at an equal timestamp. Two copies of
 * twenty lines of ordering would be two chances to drift, and a drift here would pair one
 * call's timestamp with another call's caller, which is exactly the class of bug the
 * `DISTINCT ON` below exists to prevent.
 *
 * The rationale for `DISTINCT ON` and for the total tie-break order is with the `written`
 * statement that first needed it.
 */
const TARGETS_CTE = `${INCOMING_CTE},
     targets AS (
       SELECT DISTINCT ON (p.enrollment_id)
              p.enrollment_id,
              i.ts,
              i.reached,
              i.call_outcome,
              i.caller
         FROM incoming i
         JOIN leads l ON l.ghl_contact_id = i.ghl_contact_id
         JOIN explorer_journey_profiles p ON p.lead_id = l.id
        ORDER BY p.enrollment_id,
                 i.ts DESC,
                 (i.call_outcome IS NULL),
                 i.call_outcome,
                 (i.caller IS NULL),
                 i.caller,
                 i.ghl_contact_id
     )`;

/**
 * Load a batch of connected-call timestamps.
 *
 * `now` is injected so the future-timestamp rule is testable without freezing the clock.
 */
export async function recordContactActivity(
  rows: ContactActivityRowInput[],
  now: Date = new Date(),
): Promise<ContactActivityResult> {
  const received = rows.length;
  const horizon = now.getTime() + FUTURE_SKEW_TOLERANCE_MS;

  // Future rows are dropped BEFORE the database sees them, so a bad clock upstream cannot write
  // a value that would suppress somebody forever. They are counted and reported, never silently
  // discarded: a caller whose timestamps are all being refused needs to be told, loudly.
  const usable = rows.filter((r) => new Date(r.last_connected_call_at).getTime() <= horizon);
  const rejected_future = received - usable.length;

  if (usable.length === 0) {
    return {
      received,
      matched: 0,
      unmatched: 0,
      written: 0,
      enriched: 0,
      unchanged: 0,
      rejected_future,
      unmatched_ghl_contact_ids: [],
    };
  }

  // `?? null` rather than letting the key fall out: JSON.stringify drops an undefined value
  // entirely, and while `jsonb_to_recordset` reads a missing key as NULL anyway, an explicit
  // null keeps the payload's shape the same for every row. A fixed shape is far easier to read
  // in a log when a push is being argued about.
  const payload = JSON.stringify(
    usable.map((r) => ({
      ghl_contact_id: r.ghl_contact_id,
      ts: r.last_connected_call_at,
      reached: r.reached ?? null,
      call_outcome: r.call_outcome ?? null,
      caller: r.caller ?? null,
    })),
  );

  // Which ids reach a profile at all. Distinct, because a caller may legitimately send the same
  // contact twice in one file and that is one id either way.
  const matchedRows = await sequelize.query<MatchedRow>(
    `${INCOMING_CTE}
     SELECT DISTINCT i.ghl_contact_id
       FROM incoming i
       JOIN leads l ON l.ghl_contact_id = i.ghl_contact_id
       JOIN explorer_journey_profiles p ON p.lead_id = l.id`,
    { type: QueryTypes.SELECT, replacements: { payload } },
  );

  const unmatchedRows = await sequelize.query<UnmatchedRow>(
    `${INCOMING_CTE}
     SELECT DISTINCT i.ghl_contact_id
       FROM incoming i
      WHERE NOT EXISTS (
        SELECT 1 FROM leads l
          JOIN explorer_journey_profiles p ON p.lead_id = l.id
         WHERE l.ghl_contact_id = i.ghl_contact_id)`,
    { type: QueryTypes.SELECT, replacements: { payload } },
  );

  /**
   * The same join as the UPDATE, counted in PROFILES rather than contact ids.
   *
   * Taken before the write, though it would give the same answer after: which profiles the batch
   * reaches is decided by the join, not by the stored timestamp. It exists so `written` and
   * `unchanged` can be two parts of one whole. Deriving `unchanged` from the contact-id count
   * instead would mix units and go negative on the one production contact id that is attached
   * to two leads.
   */
  const reached = await sequelize.query<ReachedRow>(
    `${INCOMING_CTE}
     SELECT DISTINCT p.enrollment_id
       FROM incoming i
       JOIN leads l ON l.ghl_contact_id = i.ghl_contact_id
       JOIN explorer_journey_profiles p ON p.lead_id = l.id`,
    { type: QueryTypes.SELECT, replacements: { payload } },
  );

  /**
   * One target row per profile, collapsing three real collisions into one write each:
   *
   *  - the same contact appearing twice in one file, which takes the later call;
   *  - one `ghl_contact_id` attached to two different leads, which exists on production today
   *    (8254 ids, 8253 distinct, so exactly one is shared) and would otherwise be two conflicting
   *    updates to the same row inside one statement;
   *  - two leads pointing at one profile, which the data does not currently contain but which
   *    nothing in the schema forbids.
   *
   * Taking the newest is the only choice consistent with forward-only: whichever row wins, the
   * stored value ends up at the newest contact time in the batch.
   *
   * ── WHY `DISTINCT ON` RATHER THAN `MAX(i.ts) GROUP BY` (T207) ──────────────
   *
   * This used to be `MAX(i.ts) GROUP BY p.enrollment_id`, which is correct for a timestamp on
   * its own and useless the moment the timestamp has companions. An aggregate answers "what is
   * the newest time" but cannot say WHICH ROW held it, so the call fields would have had to be
   * aggregated separately, and `MAX(ts)` with `MAX(call_outcome)` would cheerfully pair the
   * newest call's time with a different call's outcome, alphabetically chosen. That is a wrong
   * answer that looks entirely plausible in the column.
   *
   * `DISTINCT ON (p.enrollment_id) ... ORDER BY p.enrollment_id, i.ts DESC` keeps the whole
   * winning row together, so the four stored values always describe ONE call.
   *
   * The tie-break after `i.ts DESC` is not decoration. Two rows can legitimately carry the
   * identical timestamp, and without a total order Postgres may pick either, which would make
   * the same input produce different stored values on different runs. Idempotency is this
   * service's core property, so the order is made total: a stated outcome beats an unstated one
   * (more information wins), then caller, then the contact id as the final deterministic key.
   */
  const written = await sequelize.query<WrittenRow>(
    `${TARGETS_CTE}
     UPDATE explorer_journey_profiles p
        SET last_contacted_at = t.ts,
            last_call_reached = t.reached,
            last_call_outcome = t.call_outcome,
            last_call_caller  = t.caller,
            updated_at = NOW()
       FROM targets t
      WHERE p.enrollment_id = t.enrollment_id
        AND (p.last_contacted_at IS NULL OR p.last_contacted_at < t.ts)
     RETURNING p.enrollment_id`,
    { type: QueryTypes.SELECT, replacements: { payload } },
  );

  /**
   * The backfill: fill a call field that is empty, at a timestamp that is already stored.
   *
   * This is the half of the contract that was missing. Forward-only is right about the
   * timestamp and wrong about a column that did not exist when the row was written, so a field
   * Kes switches on today could never reach the calls we already hold. Measured on production
   * 2026-11-29: all 11 profiles her re-push matched had all three columns NULL.
   *
   * ── IT CANNOT COLLIDE WITH THE WRITE ABOVE, AND THAT IS PROVABLE ───────────
   *
   * Running second looks risky and is not, because the write above copies the winning row's
   * values VERBATIM rather than conditionally. On a row it just moved forward,
   * `p.last_contacted_at = t.ts` is now true, so this statement does reconsider it - but every
   * column now equals `t`'s, so `p.last_call_x IS NULL` holds only where `t.x IS NULL` holds,
   * and the guard below requires one column to be NULL while its incoming value is NOT. No
   * clause can be true, so a just-written row is never touched and never double counted. On
   * every other reached row the stored timestamp is strictly newer or equal, and only the equal
   * ones qualify, which is precisely the set the write above skipped.
   *
   * ── WHAT THE GUARD REFUSES ────────────────────────────────────────────────
   *
   * `COALESCE(p.x, t.x)` never overwrites a stored value, so an incoming row cannot flip an
   * outcome somebody already recorded. `last_contacted_at` is absent from the SET list, so no
   * suppression moves. And the WHERE clause requires that at least one column actually gains a
   * value, so `enriched` counts profiles that genuinely changed rather than rows the statement
   * merely looked at - which is what makes a second identical push report zero.
   */
  const enriched = await sequelize.query<WrittenRow>(
    `${TARGETS_CTE}
     UPDATE explorer_journey_profiles p
        SET last_call_reached = COALESCE(p.last_call_reached, t.reached),
            last_call_outcome = COALESCE(p.last_call_outcome, t.call_outcome),
            last_call_caller  = COALESCE(p.last_call_caller,  t.caller),
            updated_at = NOW()
       FROM targets t
      WHERE p.enrollment_id = t.enrollment_id
        AND p.last_contacted_at = t.ts
        AND ((p.last_call_reached IS NULL AND t.reached IS NOT NULL)
          OR (p.last_call_outcome IS NULL AND t.call_outcome IS NOT NULL)
          OR (p.last_call_caller  IS NULL AND t.caller IS NOT NULL))
     RETURNING p.enrollment_id`,
    { type: QueryTypes.SELECT, replacements: { payload } },
  );

  /**
   * The pause: move `last_human_reached_at` forward to the newest PAUSING call in the batch.
   *
   * Runs last so the five statements above keep their order (the unit suite queues results
   * positionally). It is independent of them: it reads only the incoming rows and its own
   * column, so it neither depends on nor disturbs the winner chosen by `TARGETS_CTE`.
   *
   * `MAX(i.ts)` is safe here where it was not above, because only one value is stored: there
   * is no companion field to pair with the wrong row. Forward-only on its own column, so a
   * replay writes nothing and an older human call cannot drag the pause backwards.
   *
   * Not counted in the response. `written` already means "a timestamp moved forward", and the
   * response shape is Kes's contract; a new count is a contract change for another day.
   */
  await sequelize.query(
    `${INCOMING_CTE},
     human AS (
       SELECT p.enrollment_id, MAX(i.ts) AS ts
         FROM incoming i
         JOIN leads l ON l.ghl_contact_id = i.ghl_contact_id
         JOIN explorer_journey_profiles p ON p.lead_id = l.id
        WHERE ${pausesOutreachSql({ reached: 'i.reached', outcome: 'i.call_outcome', caller: 'i.caller' })}
        GROUP BY p.enrollment_id
     )
     UPDATE explorer_journey_profiles p
        SET last_human_reached_at = h.ts,
            updated_at = NOW()
       FROM human h
      WHERE p.enrollment_id = h.enrollment_id
        AND (p.last_human_reached_at IS NULL OR p.last_human_reached_at < h.ts)`,
    { replacements: { payload } },
  );

  return {
    received,
    matched: matchedRows.length,
    unmatched: unmatchedRows.length,
    written: written.length,
    enriched: enriched.length,
    /**
     * Profiles the batch reached that did nothing at all, counted in the SAME unit as `written`
     * and `enriched` so the THREE always sum to the profiles reached. Keeping that sum exact is
     * what stops the arithmetic quietly absorbing a fourth outcome nobody declared.
     *
     * The three together are what tell the pushes apart, which matters because they look
     * identical from the caller's side:
     *
     *   written > 0                      new calls landed
     *   written 0, enriched > 0          the same calls, now carrying a field we were missing
     *   written 0, enriched 0, unchanged a true replay: nothing new, nothing empty left
     *
     * A quiet day never reaches here at all; an empty `rows` is a 400 at the schema.
     */
    unchanged: reached.length - written.length - enriched.length,
    rejected_future,
    unmatched_ghl_contact_ids: unmatchedRows.slice(0, UNMATCHED_SAMPLE_LIMIT).map((r) => r.ghl_contact_id),
  };
}
