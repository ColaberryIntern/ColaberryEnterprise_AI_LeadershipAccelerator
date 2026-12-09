/**
 * What a campaign message held by the kill switch looks like (stop-guard R2, plan X5).
 *
 * A held row is `status = 'paused'` with `metadata.blocked_reason = 'kill_switch'` plus the
 * activation id it belongs to. No schema change (X3): `paused` is an existing status value and
 * metadata is the existing JSONB column.
 *
 * WHY THIS MODULE IS PURE. The enrollment guard, the queue rebuild and the watchdog all need
 * to count a held row as "already queued", so that a held message never gets a duplicate next
 * to it. Those services are imported by many test suites that mock `../models`; importing a
 * database module here would break them at import time. This file imports only `Op`.
 */
import { Op, WhereOptions } from 'sequelize';

export const KILL_SWITCH_BLOCKED_REASON = 'kill_switch';

/** Ledger event types, append-only rows in `event_ledger` (no new table). */
export const KS_EVENTS = {
  snapshot: 'kill_switch_campaign_snapshot',
  queueHeld: 'kill_switch_queue_held',
  restoreStarted: 'kill_switch_restore_started',
  campaignRestored: 'kill_switch_campaign_restored',
} as const;

/** SQL fragment (alias-free) matching a held row. */
export const HELD_ROW_SQL = `status = 'paused' AND metadata->>'blocked_reason' = 'kill_switch'`;

/** A row held by the kill switch, as a Sequelize where fragment. */
export const HELD_ROW_WHERE: WhereOptions = {
  status: 'paused',
  metadata: { blocked_reason: KILL_SWITCH_BLOCKED_REASON },
} as WhereOptions;

/**
 * "Already queued" for duplicate guards: pending, processing, or held by the kill switch.
 * Combine with the caller's own keys, e.g. `{ lead_id, campaign_id, ...QUEUED_OR_HELD_WHERE }`.
 */
export const QUEUED_OR_HELD_WHERE: WhereOptions = {
  [Op.or]: [
    { status: { [Op.in]: ['pending', 'processing'] } },
    HELD_ROW_WHERE,
  ],
} as WhereOptions;
