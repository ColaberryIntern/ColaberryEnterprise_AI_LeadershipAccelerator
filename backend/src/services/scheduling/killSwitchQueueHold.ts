/**
 * The campaign queue under the kill switch (stop-guard R2; trace-r2 sections 2.2-2.5, 2.7).
 *
 * WHAT THIS DOES
 *  - `openQueuePass` is the first statement of every queue pass. It reads the switch STRICTLY
 *    (plan X1, `readAutomatedSendStop`). On or unreadable: the pass does nothing at all (no
 *    reconcile, no expiry, no claim, no AI, no send, no attempt used) and returns false. Off:
 *    it first HOLDS what the stop left behind (`holdQueueAfterStop`), then lets the pass run.
 *  - A hold moves `pending` rows to `paused` + `blocked_reason='kill_switch'` (plan X5). Turning
 *    the flag off releases nothing: only a person, through the restore route, does that.
 *  - `releaseBatchForStop` hands a claimed batch back to `pending` when the switch turns on
 *    partway through a pass, without using an attempt or moving `scheduled_for`.
 *  - `loadHeldCampaigns` / `holdClaimedRow` let the paused-campaign guard HOLD (not cancel) a
 *    row of a campaign the switch paused that is not yet restored.
 *  - D20 backstop: a switch turned on by any other path (Settings page, a script) gets an
 *    `observed` snapshot with an empty campaign list, so its due rows are still held when it
 *    is turned off.
 *
 * FAILURE PATHS
 *  - A read error on the switch = stopped (fails closed); one JSON log line from X1.
 *  - A hold that fails throws out of `openQueuePass`, the pass is skipped (returns false) and is
 *    retried on the next pass. The hold is one transaction per snapshot under an advisory lock,
 *    so three scheduler instances cannot run it twice, and a crash leaves no half-held state.
 *  - `observed` snapshot write failure is logged and the pass still returns (nothing sent).
 * NOT HANDLED: a switch turned on and off between two passes (5 minutes) by a path other than
 * `activateKillSwitch` leaves no snapshot, so nothing is held for it. Sends already in flight
 * when the switch turns on are not recalled.
 */
import { randomUUID } from 'crypto';
import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { readAutomatedSendStop } from '../automatedSendStop';
import { KILL_SWITCH_KEY } from '../launchSafety';
import { getSettingUpdatedAt } from '../settingsService';
import { classifyError } from '../../utils/errorClassifier';
import { KS_EVENTS } from './killSwitchHeld';

export type QueueStop = 'on' | 'off' | 'unreadable';

const HOLD_LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('kill_switch_queue_hold'))`;
/** A snapshot this close before the flag's own write still counts (the two run in parallel). */
const SNAPSHOT_SKEW_MS = 60_000;

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>, err?: unknown): void {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'backend', event,
    outcome: err ? 'failure' : 'success', ...(err ? { error_class: classifyError(err) } : {}), context,
  });
  if (level === 'error') console.error(line); else console.log(line);
}

/** The switch for the queue: never throws. */
export async function readStopForQueue(): Promise<QueueStop> {
  const verdict = await readAutomatedSendStop('campaign_queue');
  if (!verdict.stopped) return 'off';
  return verdict.cause === 'flag_on' ? 'on' : 'unreadable';
}

export async function insertKillSwitchLedger(
  eventType: string, entityType: string, entityId: string, payload: Record<string, unknown>, transaction?: Transaction,
): Promise<void> {
  await sequelize.query(
    `INSERT INTO event_ledger (id, event_type, actor, entity_type, entity_id, payload, created_at)
     VALUES (:id, :eventType, 'system', :entityType, :entityId, CAST(:payload AS jsonb), NOW())`,
    { replacements: { id: randomUUID(), eventType, entityType, entityId, payload: JSON.stringify(payload) }, transaction },
  );
}

/** D20: write an `observed` snapshot when the flag is on and no snapshot covers this stop. */
export async function recordObservedSnapshotIfMissing(): Promise<string | null> {
  const flagAt = await getSettingUpdatedAt(KILL_SWITCH_KEY);
  const since = new Date((flagAt ? new Date(flagAt).getTime() : Date.now()) - SNAPSHOT_SKEW_MS);
  return sequelize.transaction(async (transaction) => {
    await sequelize.query(HOLD_LOCK_SQL, { transaction });
    const found = await sequelize.query(
      `SELECT 1 AS found FROM event_ledger WHERE event_type = :type AND created_at >= :since LIMIT 1`,
      { replacements: { type: KS_EVENTS.snapshot, since }, type: QueryTypes.SELECT, transaction },
    );
    if (found.length > 0) return null;
    const activationId = randomUUID();
    await insertKillSwitchLedger(KS_EVENTS.snapshot, 'system', activationId, {
      activation_id: activationId, kind: 'observed', activated_at: flagAt ? new Date(flagAt).toISOString() : null, campaigns: [],
    }, transaction);
    log('warn', 'kill_switch.observed_snapshot', { activation_id: activationId });
    return activationId;
  });
}

interface SnapshotRow { activation_id: string; payload: { campaigns?: Array<{ id: string }> } | null }

/**
 * Hold every row the stop left behind, for each snapshot not yet held: rows that came due
 * (any campaign, including none) plus every pending row of the campaigns the switch paused.
 * Idempotent: a held snapshot has a `kill_switch_queue_held` row and is skipped. Returns rows held.
 */
export async function holdQueueAfterStop(): Promise<number> {
  const snapshots = await sequelize.query<SnapshotRow>(
    `SELECT s.entity_id AS activation_id, s.payload FROM event_ledger s
      WHERE s.event_type = :snap
        AND NOT EXISTS (SELECT 1 FROM event_ledger h WHERE h.event_type = :held AND h.entity_id = s.entity_id)
      ORDER BY s.created_at ASC`,
    { replacements: { snap: KS_EVENTS.snapshot, held: KS_EVENTS.queueHeld }, type: QueryTypes.SELECT },
  );
  let total = 0;
  for (const snap of snapshots) {
    total += await sequelize.transaction(async (transaction) => {
      await sequelize.query(HOLD_LOCK_SQL, { transaction });
      const done = await sequelize.query(
        `SELECT 1 AS found FROM event_ledger WHERE event_type = :held AND entity_id = :aid LIMIT 1`,
        { replacements: { held: KS_EVENTS.queueHeld, aid: snap.activation_id }, type: QueryTypes.SELECT, transaction },
      );
      if (done.length > 0) return 0;
      const ids = (snap.payload?.campaigns ?? []).map((c) => String(c.id));
      const campaignClause = ids.length > 0 ? ' OR campaign_id::text IN (:ids)' : '';
      const [, meta] = await sequelize.query(
        `UPDATE scheduled_emails
            SET status = 'paused',
                metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                  'blocked_reason', 'kill_switch', 'kill_switch_activation_id', CAST(:aid AS text),
                  'held_at', NOW(), 'held_scheduled_for', scheduled_for)
          WHERE status = 'pending' AND (scheduled_for <= NOW()${campaignClause})`,
        { replacements: { aid: snap.activation_id, ids }, transaction },
      ) as [unknown, { rowCount?: number | null } | undefined];
      const held = meta?.rowCount ?? 0;
      await insertKillSwitchLedger(KS_EVENTS.queueHeld, 'system', snap.activation_id, { activation_id: snap.activation_id, held }, transaction);
      log('info', 'kill_switch.queue_held', { activation_id: snap.activation_id, held, campaigns: ids.length });
      return held;
    });
  }
  return total;
}

export interface QueuePass {
  /** Campaign id -> activation id, for campaigns the switch paused and nobody restored yet. */
  heldCampaigns: Map<string, string>;
}

/**
 * The first statement of a queue pass. Returns null when the pass must do nothing. Never throws.
 */
export async function openQueuePass(): Promise<QueuePass | null> {
  const stop = await readStopForQueue();
  if (stop !== 'off') {
    log('warn', 'campaign_queue.pass_stopped', { stop });
    if (stop === 'on') {
      try { await recordObservedSnapshotIfMissing(); } catch (err) { log('error', 'kill_switch.observed_snapshot_failed', {}, err); }
    }
    return null;
  }
  try {
    await holdQueueAfterStop();
    return { heldCampaigns: await loadHeldCampaigns() };
  } catch (err) {
    // Not holding = not sending: a pass that could not hold what the stop left would send it,
    // and one that cannot tell which paused campaigns are held would cancel their rows.
    log('error', 'kill_switch.queue_hold_failed', {}, err);
    return null;
  }
}

/** Campaign id -> the latest activation that paused it and has not restored it yet. */
export async function loadHeldCampaigns(): Promise<Map<string, string>> {
  const rows = await sequelize.query<{ activation_id: string; campaign_id: string }>(
    `SELECT s.entity_id AS activation_id, c.value->>'id' AS campaign_id
       FROM event_ledger s
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(s.payload->'campaigns') = 'array' THEN s.payload->'campaigns' ELSE '[]'::jsonb END) c(value)
      WHERE s.event_type = :snap
        AND NOT EXISTS (SELECT 1 FROM event_ledger r
                         WHERE r.event_type = :restored AND r.entity_id = c.value->>'id'
                           AND r.payload->>'activation_id' = s.entity_id)
      ORDER BY s.created_at ASC`,
    { replacements: { snap: KS_EVENTS.snapshot, restored: KS_EVENTS.campaignRestored }, type: QueryTypes.SELECT },
  );
  const map = new Map<string, string>();
  for (const r of rows) map.set(String(r.campaign_id), String(r.activation_id));
  return map;
}

/** Hold one claimed row (`processing` -> `paused` + kill_switch metadata). No attempt used. */
export async function holdClaimedRow(rowId: string, activationId: string): Promise<boolean> {
  const [, meta] = await sequelize.query(
    `UPDATE scheduled_emails
        SET status = 'paused', processing_started_at = NULL, processor_id = NULL,
            metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
              'blocked_reason', 'kill_switch', 'kill_switch_activation_id', CAST(:aid AS text),
              'held_at', NOW(), 'held_scheduled_for', scheduled_for)
      WHERE id = :rowId AND status = 'processing'`,
    { replacements: { rowId, aid: activationId } },
  ) as [unknown, { rowCount?: number | null } | undefined];
  return (meta?.rowCount ?? 0) > 0;
}

// Kept LAST in the file: the cancellation-reason guard reads 900 characters after each
// `UPDATE scheduled_emails`, and this statement neither cancels nor holds anything.
/** Hand this processor's still-claimed rows back to `pending` (no attempt used). Never throws. */
export async function releaseBatchForStop(processorId: string, stop: string): Promise<number> {
  try {
    const [, meta] = await sequelize.query(
      `UPDATE scheduled_emails SET status = 'pending', processing_started_at = NULL, processor_id = NULL
        WHERE processor_id = :processorId AND status = 'processing'`,
      { replacements: { processorId } },
    ) as [unknown, { rowCount?: number | null } | undefined];
    const released = meta?.rowCount ?? 0;
    log('warn', 'campaign_queue.batch_released_for_stop', { stop, released });
    return released;
  } catch (err) {
    // Left in `processing`: stale recovery requeues it later. Logged, never swallowed silently.
    log('error', 'campaign_queue.batch_release_failed', { stop }, err);
    return 0;
  }
}
