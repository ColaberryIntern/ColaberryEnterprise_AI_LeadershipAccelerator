/**
 * broadcastCommandService — persists producer commands and provider events for one
 * occurrence, and emits the domain event when a broadcast actually goes live.
 *
 * The decision logic is NOT here. It lives in broadcastStateMachine, which is pure and
 * exhaustively tested; this module is the thin I/O layer that loads a row, asks the machine
 * what should happen, writes the result under an optimistic-concurrency guard, and emits.
 *
 * Three things worth knowing about the write path:
 *
 * CONCURRENCY IS ENFORCED BY THE UPDATE, NOT BY THE READ. The machine checks the version it
 * was handed, but a check-then-write still races: two callers can both read version 4 and
 * both pass. So the UPDATE itself carries `WHERE version = :expected`, and an affected-row
 * count of 0 is the real conflict signal. This is the same arbitrated-by-the-database shape
 * that email/idempotentSend.ts uses, and for the same reason — the app cannot win that race
 * on its own.
 *
 * SessionWentLive IS EMITTED, FINALLY. The constant has existed at roomEvents.ts:14 with a
 * no-op handler since the rooms feature shipped, and nothing has ever emitted it. The outbox
 * dedupes on (eventType, aggregateId, discriminator), so the discriminator is the occurrence
 * version at go-live: a retried command cannot double-emit, and a genuine
 * live -> reconnecting -> live cycle does not re-announce either, because going live again
 * is a provider-health transition, not a second go_live command.
 *
 * THE ZOOM PUSH IS NOW DRIVEN FROM HERE. `mark_content_started` starts the Zoom-to-Cloudflare
 * feed and `end`/`cancel` stop it, through broadcastLivestreamControl. Before this, both were
 * a person running a script from a laptop, which is why the 30 November recording ran 49
 * minutes past the producer's "end": `end` was editorial only and nothing told Zoom to stop.
 * Both calls are post-commit and best-effort - a producer's button must not fail because an
 * upstream did.
 */
import { sequelize } from '../../config/database';
import BroadcastOccurrence from '../../models/BroadcastOccurrence';
import { emitRoomEvent } from '../communityRooms/roomOutboxService';
import { ROOM_EVENTS } from '../communityRooms/roomEvents';
import { ensureTraceId } from '../../utils/requestContext';
import {
  applyProducerCommand,
  applyProviderEvent,
  type ProducerCommand,
  type ProviderEvent,
  type OccurrenceState,
  type EndReason,
} from './broadcastStateMachine';
import { rollUpOccurrence } from './broadcastPopulationService';
import {
  startLivestreamForOccurrence,
  stopLivestreamForOccurrence,
} from './broadcastLivestreamControl';

export interface CommandRequest {
  occurrenceId: string;
  command: ProducerCommand;
  expectedVersion: number;
  isProducer: boolean;
  nowMs?: number;
  /**
   * Who is ending it, on an `end` command. Omitted means a person pressed the button, which is
   * what every caller before L7.4's safety net was.
   */
  endReason?: EndReason;
}

export interface CommandResponse {
  ok: boolean;
  occurrence?: BroadcastOccurrence;
  noop?: boolean;
  error_class?: string;
  status?: number;
  reason?: string;
}

function tagged(error_class: string, status: number, reason: string): CommandResponse {
  return { ok: false, error_class, status, reason };
}

function toState(o: BroadcastOccurrence): OccurrenceState {
  return {
    editorial_state: o.editorial_state,
    provider_health: o.provider_health,
    version: o.version,
    content_started_at: o.content_started_at,
    ended_at: o.ended_at,
    end_reason: o.end_reason,
  };
}

/**
 * Apply a producer command. Returns the updated row, or a tagged refusal.
 *
 * Note the ordering: the state machine decides, the database arbitrates, and only a write
 * that actually changed a row emits anything. An event emitted before the commit would
 * announce a broadcast that might not have gone live.
 */
export async function runProducerCommand(req: CommandRequest): Promise<CommandResponse> {
  const nowMs = req.nowMs ?? Date.now();

  const occurrence = await BroadcastOccurrence.findByPk(req.occurrenceId);
  if (!occurrence) return tagged('NotFoundError', 404, 'occurrence_not_found');

  const decision = applyProducerCommand(toState(occurrence), req.command, {
    expectedVersion: req.expectedVersion,
    nowMs,
    isProducer: req.isProducer,
    endReason: req.endReason,
  });

  if (!decision.ok) {
    /**
     * THE REFUSAL CARRIES THE ROW IT WAS JUDGED AGAINST.
     *
     * A version conflict is the one refusal a client can act on by itself: it means the
     * occurrence moved, so the right next step is to act on the version that is actually
     * current. The frontend has been reading a `version` off this response since the End
     * control shipped (broadcastProducer.ts), and nothing ever put one there — so every
     * conflict reported `currentVersion: undefined` and a producer had no way forward but
     * to reload. Returning the row lets the controller answer with the truth.
     */
    return {
      ok: false,
      occurrence,
      error_class: decision.error_class,
      status: decision.status,
      reason: decision.reason,
    };
  }
  if (decision.noop || !decision.patch) {
    // A duplicate click. Deliberately does NOT bump the version, so a concurrent caller
    // holding the same version is not spuriously conflicted by someone else's no-op.
    return { ok: true, noop: true, occurrence };
  }

  const patch = decision.patch;
  const wentLive = patch.editorial_state === 'live';
  const ended = patch.editorial_state === 'ended';
  const cancelled = patch.editorial_state === 'cancelled';
  /**
   * The feed starts when the CONTENT starts, not when the audience is let in. See
   * broadcastLivestreamControl's own header for why that is the right command: `go_live` only
   * makes an occurrence watchable, and the state machine already requires content_started_at
   * before it, so this gives Cloudflare time to accept the push before anyone is told to look.
   */
  const contentStarted = req.command === 'mark_content_started' && !!patch.content_started_at;

  const updated = await sequelize.transaction(async (tx) => {
    // The guard that actually matters: another writer between our read and this write
    // leaves version != expected, so this updates 0 rows.
    const [affected] = await BroadcastOccurrence.update(
      patch,
      { where: { id: req.occurrenceId, version: req.expectedVersion }, transaction: tx },
    );
    if (affected === 0) return null;
    return BroadcastOccurrence.findByPk(req.occurrenceId, { transaction: tx });
  });

  if (!updated) {
    /**
     * Lost the write race. The row we read is already stale by definition, so it is re-read
     * rather than echoed: reporting the version we started from would send the client back
     * with exactly the number that just failed. A null here means the occurrence was deleted
     * mid-flight, which is a conflict too.
     */
    const current = await BroadcastOccurrence.findByPk(req.occurrenceId);
    return {
      ...tagged('VersionConflict', 409, 'row changed between read and write'),
      occurrence: current ?? undefined,
    };
  }

  if (wentLive) {
    // Post-commit, so a rolled-back transition never announces itself. The outbox is
    // idempotent on its key, so a retry of this whole function emits once.
    await emitRoomEvent({
      eventType: ROOM_EVENTS.SessionWentLive,
      aggregateType: 'broadcast',
      aggregateId: updated.id,
      discriminator: String(updated.version),
      correlationId: ensureTraceId(),
      payload: {
        occurrence_key: updated.occurrence_key,
        room_id: updated.room_id,
        access_mode: updated.access_mode,
        content_started_at: updated.content_started_at?.toISOString() ?? null,
        preview_seconds: updated.preview_seconds,
      },
    });
  }

  if (ended) {
    /**
     * C8.10 - freeze the audience numbers for this airing now that it is over.
     *
     * Post-commit and best-effort, for the rule the telemetry service states: telemetry
     * must never break the thing it measures, and a producer's "end" must not fail
     * because a derived count could not be written. The rollup is idempotent and
     * recomputes from the viewer rows, so the next run corrects anything a failure here
     * left behind - which is also why a late beat landing after this does not corrupt the
     * figure permanently.
     */
    try {
      await rollUpOccurrence(updated.id, Date.now());
    } catch (err) {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'broadcast-population',
        event: 'occurrence_rollup_failed',
        outcome: 'failure',
        error_class: (err as Error)?.name ?? 'UnexpectedError',
        occurrence_id: updated.id,
        message: (err as Error)?.message,
      }));
    }
  }

  /**
   * THE FEED ITSELF, which until now was a person running a script.
   *
   * Post-commit and best-effort, for the same reason the rollup above is: a producer's command
   * must not fail because Zoom rate-limited us. `startLivestreamForOccurrence` and its sibling
   * never throw and never return a rejected promise, so the try/catch is belt-and-braces
   * against a future change rather than an expected path.
   *
   * Idempotency is inherited, not re-implemented: this line is only reached when the UPDATE
   * guarded by `WHERE version = :expected` actually changed a row, and `mark_content_started`
   * is a no-op once the anchor is set. A duplicate click therefore cannot start a second push.
   */
  if (contentStarted || ended || cancelled) {
    const correlationId = ensureTraceId();
    try {
      if (contentStarted) await startLivestreamForOccurrence(updated.id, { correlationId });
      else await stopLivestreamForOccurrence(updated.id, { correlationId });
    } catch (err) {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'broadcast-livestream',
        event: contentStarted ? 'livestream_start_threw' : 'livestream_stop_threw',
        outcome: 'failure',
        error_class: (err as Error)?.name ?? 'UnexpectedError',
        occurrence_id: updated.id,
        correlation_id: correlationId,
        message: (err as Error)?.message,
      }));
    }
  }

  return { ok: true, occurrence: updated };
}

/**
 * Fold a provider health event into the occurrence.
 *
 * `lastAppliedMs` is the caller's record of the newest provider event already applied; the
 * machine drops anything at or before it, so a late or duplicated webhook cannot drag a live
 * broadcast backwards. This never emits SessionWentLive: a provider cannot publish a
 * broadcast, only a producer can.
 */
export async function runProviderEvent(
  occurrenceId: string,
  event: ProviderEvent,
  lastAppliedMs: number,
): Promise<CommandResponse> {
  const occurrence = await BroadcastOccurrence.findByPk(occurrenceId);
  if (!occurrence) return tagged('NotFoundError', 404, 'occurrence_not_found');

  const decision = applyProviderEvent(toState(occurrence), event, lastAppliedMs);
  if (decision.noop || !decision.patch) return { ok: true, noop: true, occurrence };

  const expected = occurrence.version;
  const [affected] = await BroadcastOccurrence.update(
    decision.patch,
    { where: { id: occurrenceId, version: expected } },
  );
  if (affected === 0) return tagged('VersionConflict', 409, 'row changed between read and write');

  const updated = await BroadcastOccurrence.findByPk(occurrenceId);
  return { ok: true, occurrence: updated! };
}
