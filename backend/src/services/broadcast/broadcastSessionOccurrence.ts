/**
 * The first supported way to create a broadcast occurrence: from an Accelerator session.
 *
 * Before this, the only `BroadcastOccurrence.create` call in the backend lived inside
 * broadcastBackfillRunner — a dry-run-by-default historical migration with batch reversal — so
 * nobody, admin or engineer, had a supported way to create one. The backfill stays untouched:
 * its batch-reversal contract is for one-shot history, not for live operation.
 *
 * CREATION IS NOT A TRANSITION, so this deliberately does not go through `runProducerCommand`.
 * That service loads an existing row and 404s otherwise. Going live stays a producer command on
 * the existing route; this only brings the row into being, in the most restrictive state.
 *
 * IDEMPOTENCY IS THE DATABASE'S JOB. `uq_broadcast_source_ref` is UNIQUE on
 * (source_type, source_id), so a second "enable live" for the same session physically cannot
 * mint a second occurrence — the losing insert raises and we converge on the row that already
 * exists. That same constraint is why a re-timed session UPDATES its occurrence rather than
 * creating another: a session holds at most one source-linked occurrence by constraint, not by
 * convention.
 *
 * NOTHING HERE GUESSES A TIME. `deriveStartInstant` reports `derived: false` rather than
 * returning a plausible Date, and this refuses on that signal. An occurrence scheduled at a
 * guessed instant is worse than no occurrence: the preview window and the whole access decision
 * are measured from it.
 *
 * CANCELLING IS A ONE-WAY DOOR, AND THIS IS WHERE THAT BECOMES VISIBLE. `cancelled` has no
 * outbound transition at all (`broadcastStateMachine.ts`: `cancelled: []`), and the UNIQUE
 * constraint above means the session cannot be handed a second occurrence — so once an airing is
 * cancelled, that class can never go on air again, and re-scheduling it does not bring it back.
 * Whether that is the behavior Colaberry wants is a product decision rather than an
 * implementation one, so it is recorded in the program spec for Ali rather than changed here.
 * What IS corrected here is the reporting: this used to refuse with `already_aired`, which is the
 * one thing that is not true about a show cancelled before it ever aired.
 */
import { sequelize } from '../../config/database';
import BroadcastOccurrence, { BroadcastAccessMode } from '../../models/BroadcastOccurrence';
import { deriveStartInstant, occurrenceKeyFor } from './broadcastIdentity';
import { planLiveInput, provisionLiveInput } from './broadcastInputBinding';
import { deleteLiveInput } from './providers/cloudflareStreamProvider';

/** States in which re-timing an occurrence is still honest. */
const RETIMEABLE = new Set(['scheduled', 'backstage']);

export type EnsureOutcome = 'created' | 'retimed' | 'unchanged' | 'refused';

export type EnsureRefusal =
  | 'no_room'
  | 'undeterminable_start'
  /** The occurrence has aired, or is airing: moving it would rewrite history. */
  | 'already_aired'
  /**
   * The occurrence was cancelled and is therefore unreachable forever. Its own reason, because
   * `already_aired` asserts an airing that never happened — and because the two need different
   * actions from whoever reads the log: an aired show is simply not re-timeable, while a
   * cancelled one means the class has no route back onto Live at all.
   */
  | 'cancelled'
  /** No live input could be resolved, so the occurrence would be unplayable. L5.4. */
  | 'no_live_input';

export interface EnsureOccurrenceResult {
  outcome: EnsureOutcome;
  occurrenceId: string | null;
  /** Present only when outcome is 'refused'. Machine-readable, for the caller's log. */
  reason?: EnsureRefusal;
  /**
   * Whatever the refusal has to add: broadcastIdentity's own reason when the start instant could
   * not be derived, and the occurrence's editorial state for the two refusals that depend on it.
   * The comment used to name only the first, which stopped being the whole truth once a refusal
   * started carrying a state — a reader has to know `detail` is not one fixed thing.
   */
  detail?: string;
}

/** Only the fields this module reads — so a test does not have to build a whole model. */
export interface SessionForOccurrence {
  id: string;
  title: string;
  session_date?: string | null;
  start_time?: string | null;
}

interface ExistingRow {
  id: string;
  occurrence_key: string;
  editorial_state: string;
}

function log(event: string, outcome: string, context: Record<string, unknown>): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: outcome === 'failure' ? 'warn' : 'info',
    service: 'broadcast',
    event,
    outcome,
    context,
  }));
}

/**
 * Clean up a live input we minted for a row that never got written.
 *
 * Best-effort on purpose: a failed cleanup must not turn a CONVERGED outcome into an error, or
 * two concurrent "enable live" clicks would report a failure to the admin when the occurrence
 * exists and is correct. The uid is logged at error level when it cannot be removed, which is
 * the only thing that makes the leak findable later.
 */
async function discardOrphanedInput(uid: string, sessionId: string): Promise<void> {
  try {
    await deleteLiveInput(uid);
    log('broadcast_orphan_input_discarded', 'success', { sessionId, uid });
  } catch (err) {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'broadcast',
      event: 'broadcast_orphan_input_leaked',
      outcome: 'failure',
      error_class: (err as { error_class?: string })?.error_class ?? (err as Error)?.name ?? 'UnexpectedError',
      context: { sessionId, uid },
    }));
  }
}

/** The occurrence already linked to this session, or null. */
async function findExisting(sessionId: string): Promise<ExistingRow | null> {
  const [rows] = await sequelize.query(
    `SELECT o.id, o.occurrence_key, o.editorial_state
       FROM broadcast_source_refs r
       JOIN broadcast_occurrences o ON o.id = r.occurrence_id
      WHERE r.source_type = 'live_session' AND r.source_id = :sid
      LIMIT 1`,
    { replacements: { sid: sessionId } },
  );
  const list = rows as ExistingRow[];
  return list.length ? list[0] : null;
}

/**
 * One occurrence plus its authoritative source ref, in one transaction.
 *
 * `batch_id` is left NULL: that column exists so a backfill run can be reversed with one
 * predicate, and a row created by normal operation must never look like backfill output.
 */
async function createLinked(
  session: SessionForOccurrence,
  roomId: string,
  key: string,
  startsAt: Date,
  provider: string,
  providerSessionId: string,
  accessMode: BroadcastAccessMode,
): Promise<string> {
  let createdId = '';
  await sequelize.transaction(async (tx) => {
    const occurrence = await BroadcastOccurrence.create(
      {
        occurrence_key: key,
        title: session.title,
        room_id: roomId,
        scheduled_start_at: startsAt,
        /*
         * Stated explicitly even when it matches the column default. The acceptance criterion is
         * that the default is the most restrictive, and an explicit value is what a test can
         * assert on; a silent reliance on a default cannot be distinguished from a default that
         * has since been changed.
         *
         * D4: this is now the caller's choice rather than a constant, because Studio setup asks
         * the operator for it. The PARAMETER still defaults to 'private', so every caller that
         * does not care — including the session setup flow at acceleratorService.ts:89 — behaves
         * exactly as it did, and the most restrictive value remains what you get by saying
         * nothing. This is the only place access_mode is ever written: the retime path below
         * deliberately does not touch it, per ensureBroadcastSchema.ts:101-102, "a later policy
         * edit is a new version, never an in-place widening of who could watch".
         */
        access_mode: accessMode,
        editorial_state: 'scheduled',
        // L5.4: without these, playback has nothing telling it which live input to sign, and
        // the occurrence is real, correctly gated, and unplayable.
        provider,
        provider_session_id: providerSessionId,
        // L5.4: without these, playback has nothing telling it which live input to sign, and
        // the occurrence is real, correctly gated, and unplayable.
      } as any,
      { transaction: tx },
    );
    await sequelize.query(
      `INSERT INTO broadcast_source_refs (occurrence_id, source_type, source_id, is_authoritative, linked_reason)
       VALUES (:occurrenceId, 'live_session', :sourceId, true, :reason)`,
      {
        replacements: {
          occurrenceId: occurrence.id,
          sourceId: session.id,
          reason: 'live enabled on the session setup flow',
        },
        transaction: tx,
      },
    );
    createdId = occurrence.id;
  });
  return createdId;
}

/**
 * Ensure the broadcast occurrence for a session exists and is scheduled at the right instant.
 *
 * Never throws for an expected refusal — the caller logs the reason and carries on, because a
 * broadcast problem must not fail session creation. A genuine infrastructure error still throws.
 */
export async function ensureOccurrenceForSession(
  session: SessionForOccurrence,
  roomId: string | null,
  /**
   * D4. The access mode to stamp on a NEWLY CREATED occurrence. Ignored on every other path,
   * because an existing occurrence's policy is write-once by the invariant at
   * ensureBroadcastSchema.ts:101-102 — a change there is a new version, not an edit.
   *
   * Defaulted rather than required so existing callers are untouched and the value you get by
   * saying nothing is still the most restrictive one.
   */
  accessMode: BroadcastAccessMode = 'private',
): Promise<EnsureOccurrenceResult> {
  // A private occurrence with no room is unreachable by design: room eligibility fails closed
  // on a null room_id. Creating one would be an orphan nobody, Ali included, could ever watch.
  if (!roomId) {
    log('broadcast_occurrence_refused', 'failure', { sessionId: session.id, reason: 'no_room' });
    return { outcome: 'refused', occurrenceId: null, reason: 'no_room' };
  }

  const instant = deriveStartInstant({
    sourceType: 'live_session',
    sourceId: session.id,
    sessionDate: session.session_date ?? undefined,
    rawStartTime: session.start_time ?? undefined,
  } as any);

  if (!instant.derived || !instant.startsAt) {
    log('broadcast_occurrence_refused', 'failure', {
      sessionId: session.id, reason: 'undeterminable_start', detail: instant.reason,
    });
    return {
      outcome: 'refused', occurrenceId: null,
      reason: 'undeterminable_start', detail: instant.reason,
    };
  }

  const key = occurrenceKeyFor('live_session', session.id, instant.startsAt);

  /**
   * THE PLAN IS CHECKED BEFORE ANYTHING IS WRITTEN; THE INPUT IS CREATED ONLY IF WE WRITE.
   *
   * The refusal has to come first, because an occurrence that looks fine and cannot play is
   * worse than no occurrence: it is discovered by an audience rather than by an admin. But under
   * `per_occurrence` (10540856427) resolving the input MINTS one, and minting on a call that
   * turns out to be a no-op would leave a billable orphan behind every time anyone re-saved a
   * session. So the pure plan is evaluated here and the network call happens inside the create
   * branch, which is the only path that consumes it.
   */
  const plan = planLiveInput();
  if (plan.kind === 'refuse') {
    log('broadcast_occurrence_refused', 'failure', {
      sessionId: session.id, reason: 'no_live_input', detail: plan.reason,
    });
    return {
      outcome: 'refused', occurrenceId: null,
      reason: 'no_live_input', detail: plan.reason,
    };
  }

  const existing = await findExisting(session.id);

  if (!existing) {
    const binding = await provisionLiveInput({ occurrenceKey: key, title: session.title });
    if (!binding.bound) {
      log('broadcast_occurrence_refused', 'failure', {
        sessionId: session.id, reason: 'no_live_input', detail: binding.reason,
      });
      return {
        outcome: 'refused', occurrenceId: null,
        reason: 'no_live_input', detail: binding.reason,
      };
    }

    try {
      const id = await createLinked(
        session, roomId, key, instant.startsAt, binding.provider, binding.providerSessionId,
        accessMode,
      );
      log('broadcast_occurrence_created', 'success', {
        sessionId: session.id, occurrenceId: id, key, strategy: binding.strategy,
      });
      return { outcome: 'created', occurrenceId: id };
    } catch (err: any) {
      // The unique indexes are the arbiter, not the read above: another request may have created
      // this between the SELECT and the INSERT. A lost race is convergence, not an error.
      if (err?.name === 'SequelizeUniqueConstraintError') {
        const now = await findExisting(session.id);
        log('broadcast_occurrence_converged', 'success', {
          sessionId: session.id, occurrenceId: now?.id ?? null,
        });
        /**
         * THE COMPENSATING ACTION, and the layer this design actually rests on.
         *
         * We minted an input and then lost the insert. The winning row has its own input, so
         * ours belongs to nothing - and an orphaned live input is billable and its recordings
         * cannot be attributed to any class, which is precisely what per-occurrence inputs are
         * for. Cloudflare's idempotency header is the first line of defence, but whether it is
         * honoured on live inputs has never been verified against the live API, so this does
         * not depend on it.
         *
         * Only for a freshly minted input: deleting the SHARED one would take down every
         * future class, so the strategy is checked, not assumed.
         */
        if (binding.strategy === 'per_occurrence') {
          await discardOrphanedInput(binding.providerSessionId, session.id);
        }
        return { outcome: 'unchanged', occurrenceId: now?.id ?? null };
      }
      throw err;
    }
  }

  if (existing.occurrence_key === key) {
    return { outcome: 'unchanged', occurrenceId: existing.id };
  }

  // The key embeds the start instant, so a rescheduled session produces a different key. Moving
  // a show that has already gone live or finished would rewrite history, so it is refused rather
  // than silently applied — and refused loudly, because the admin just changed the date.
  //
  // TWO REASONS, NOT ONE. Everything outside RETIMEABLE is refused, but a cancelled occurrence
  // is refused for the opposite reason to an aired one: not "this already happened, leave it
  // alone" but "this never happened and now never can". They are the same branch and they are
  // not the same event, so they do not share a reason string.
  if (!RETIMEABLE.has(existing.editorial_state)) {
    const reason: EnsureRefusal = existing.editorial_state === 'cancelled'
      ? 'cancelled'
      : 'already_aired';
    log('broadcast_occurrence_refused', 'failure', {
      sessionId: session.id, occurrenceId: existing.id,
      reason, editorial_state: existing.editorial_state,
    });
    return {
      outcome: 'refused', occurrenceId: existing.id,
      reason, detail: existing.editorial_state,
    };
  }

  await sequelize.query(
    `UPDATE broadcast_occurrences
        SET occurrence_key = :key,
            scheduled_start_at = :startsAt,
            title = :title,
            version = version + 1,
            updated_at = now()
      WHERE id = :id`,
    {
      replacements: {
        key, startsAt: instant.startsAt, title: session.title, id: existing.id,
      },
    },
  );
  log('broadcast_occurrence_retimed', 'success', {
    sessionId: session.id, occurrenceId: existing.id, key,
  });
  return { outcome: 'retimed', occurrenceId: existing.id };
}

/** Whether live is enabled for a session — the occurrence's existence IS the flag. */
export async function isLiveEnabledForSession(sessionId: string): Promise<boolean> {
  return (await findExisting(sessionId)) !== null;
}
