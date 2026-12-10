/**
 * Release (or retire) the campaign messages held by ONE kill-switch activation for ONE campaign
 * (stop-guard R2, trace 2.10 step 3). Called only by the person-driven restore service.
 *
 * In one transaction, under a per-(activation, campaign) advisory lock, with the held rows
 * locked FOR UPDATE:
 *   (a) a row whose email already went out (matching outbound comm log since it was created,
 *       the reconcileStrandedSends predicate) -> `sent`, never re-sent;
 *   (b) a row a newer row of the same lead+sequence+step replaced -> cancelled `sequence_reenrolled`;
 *   (c) the rest are planned by `planCatchUp` (pure): expired past the 14-day limit
 *       (`auto_expired_stale`), late event reminders dropped (`event_already_started`), the
 *       others back to `pending` at a paced slot with `original_scheduled_for` kept, so the
 *       stale expiry still measures from the original time. `attempts_made` is untouched;
 *   (d) the `kill_switch_campaign_restored` marker is written, so running it again changes nothing.
 * Every cancel goes through cancelScheduledMessagesWhere (the reason guard).
 *
 * FAILURE PATH: any error rolls the whole transaction back; the rows stay held and the marker
 * absent, so the person can run the restore again. Nothing is sent here: released rows are
 * sent later by the queue processor, under all its normal limits.
 */
import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { cancelScheduledMessagesWhere } from './cancelScheduledMessage';
import { planCatchUp, CatchUpRow } from './killSwitchCatchUp';
import { HELD_ROW_SQL, KS_EVENTS } from './killSwitchHeld';
import { insertKillSwitchLedger } from './killSwitchQueueHold';

export interface RestoreRowsInput {
  activationId: string;
  /** null = the held rows that have no campaign. */
  campaignId: string | null;
  perHour: number;
  maxAgeDays: number;
  now: Date;
  restoredBy: string;
}

export interface RestoreRowsResult {
  already_restored: boolean;
  held: number;
  already_sent: number;
  superseded: number;
  expired: number;
  dropped_late_event: number;
  released: number;
}

interface HeldRow { id: string; campaign_id: string | null; scheduled_for: Date | string; metadata: Record<string, unknown> | null }

const NO_CAMPAIGN = 'no_campaign';
const CHUNK = 500;

function campaignClause(campaignId: string | null): string {
  return campaignId === null ? 'campaign_id IS NULL' : 'campaign_id::text = :cid';
}

/** The held rows of this activation and campaign, as a where clause with replacements. */
export function heldRowsSql(campaignId: string | null): string {
  return `${HELD_ROW_SQL} AND metadata->>'kill_switch_activation_id' = :aid AND ${campaignClause(campaignId)}`;
}

function toDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v instanceof Date ? v.toISOString() : v));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The time a held row was due before the stop. */
export function originalTimeOf(row: HeldRow): Date {
  const m = row.metadata ?? {};
  return toDate(m.original_scheduled_for) ?? toDate(m.held_scheduled_for) ?? toDate(row.scheduled_for) ?? new Date(0);
}

export function toCatchUpRow(row: HeldRow): CatchUpRow {
  const m = row.metadata ?? {};
  return {
    id: String(row.id),
    campaignId: row.campaign_id === null ? null : String(row.campaign_id),
    originalScheduledFor: originalTimeOf(row),
    eventCountdown: m.event_countdown === true || m.event_countdown === 'true',
    eventStartsAt: toDate(m.event_starts_at),
  };
}

async function markAlreadySent(ids: string[], transaction: Transaction): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE scheduled_emails se
        SET status = 'sent',
            sent_at = COALESCE(se.sent_at, (
              SELECT MAX(cl.created_at) FROM communication_logs cl
               WHERE cl.lead_id = se.lead_id AND cl.campaign_id = se.campaign_id
                 AND cl.direction = 'outbound' AND cl.subject = se.subject)),
            metadata = (COALESCE(se.metadata, '{}'::jsonb) - 'blocked_reason')
              || jsonb_build_object('reconciled_stranded', true, 'reconciled_at', NOW())
      WHERE se.id IN (:ids) AND se.status = 'paused' AND se.metadata->>'blocked_reason' = 'kill_switch'
        AND se.channel = 'email'
        AND EXISTS (SELECT 1 FROM communication_logs cl
                     WHERE cl.lead_id = se.lead_id AND cl.campaign_id = se.campaign_id
                       AND cl.direction = 'outbound' AND cl.subject = se.subject
                       AND cl.created_at >= se.created_at)
      RETURNING se.id`,
    { replacements: { ids }, type: QueryTypes.SELECT, transaction },
  );
  return rows.map((r) => String(r.id));
}

async function findSuperseded(ids: string[], transaction: Transaction): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await sequelize.query<{ id: string }>(
    `SELECT h.id FROM scheduled_emails h
      WHERE h.id IN (:ids) AND h.sequence_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM scheduled_emails n
                     WHERE n.lead_id = h.lead_id AND n.sequence_id = h.sequence_id
                       AND n.step_index = h.step_index AND n.id <> h.id
                       AND n.status IN ('pending', 'processing', 'sent')
                       AND n.created_at > h.created_at)`,
    { replacements: { ids }, type: QueryTypes.SELECT, transaction },
  );
  return rows.map((r) => String(r.id));
}

async function releaseAt(release: Array<{ id: string; slot: Date }>, restoredBy: string, transaction: Transaction): Promise<number> {
  let n = 0;
  for (let i = 0; i < release.length; i += CHUNK) {
    const part = release.slice(i, i + CHUNK);
    const [, meta] = await sequelize.query(
      `UPDATE scheduled_emails se
          SET status = 'pending', scheduled_for = v.slot,
              metadata = (COALESCE(se.metadata, '{}'::jsonb) - 'blocked_reason') || jsonb_build_object(
                'original_scheduled_for', COALESCE(se.metadata->>'original_scheduled_for', se.metadata->>'held_scheduled_for',
                                                   to_jsonb(se.scheduled_for) #>> '{}'),
                'restored_at', NOW(), 'restored_by', CAST(:by AS text), 'restored_from_kill_switch', true)
         FROM (SELECT unnest(ARRAY[:ids]::uuid[]) AS id, unnest(ARRAY[:slots]::timestamptz[]) AS slot) v
        WHERE se.id = v.id AND se.status = 'paused' AND se.metadata->>'blocked_reason' = 'kill_switch'`,
      { replacements: { ids: part.map((r) => r.id), slots: part.map((r) => r.slot.toISOString()), by: restoredBy }, transaction },
    ) as [unknown, { rowCount?: number | null } | undefined];
    n += meta?.rowCount ?? 0;
  }
  return n;
}

const EMPTY: Omit<RestoreRowsResult, 'already_restored'> = { held: 0, already_sent: 0, superseded: 0, expired: 0, dropped_late_event: 0, released: 0 };

/** Restore the held rows of one campaign (or of no campaign). Idempotent. */
export async function restoreHeldRows(input: RestoreRowsInput): Promise<RestoreRowsResult> {
  const entityId = input.campaignId ?? NO_CAMPAIGN;
  const replacements = { aid: input.activationId, cid: input.campaignId };
  return sequelize.transaction(async (transaction) => {
    await sequelize.query(`SELECT pg_advisory_xact_lock(hashtext(:key))`,
      { replacements: { key: `kill_switch_restore:${input.activationId}:${entityId}` }, transaction });
    const done = await sequelize.query(
      `SELECT 1 AS found FROM event_ledger WHERE event_type = :type AND entity_id = :entityId AND payload->>'activation_id' = :aid LIMIT 1`,
      { replacements: { type: KS_EVENTS.campaignRestored, entityId, aid: input.activationId }, type: QueryTypes.SELECT, transaction },
    );
    if (done.length > 0) return { already_restored: true, ...EMPTY };

    const held = await sequelize.query<HeldRow>(
      `SELECT id, campaign_id, scheduled_for, metadata FROM scheduled_emails WHERE ${heldRowsSql(input.campaignId)}
        ORDER BY scheduled_for ASC FOR UPDATE`,
      { replacements, type: QueryTypes.SELECT, transaction },
    );
    const ids = held.map((r) => String(r.id));
    const sent = new Set(await markAlreadySent(ids, transaction));
    const left = ids.filter((id) => !sent.has(id));
    const superseded = await findSuperseded(left, transaction);
    if (superseded.length > 0) {
      await cancelScheduledMessagesWhere({ id: superseded }, 'sequence_reenrolled', { statuses: ['paused'], transaction });
    }
    const gone = new Set([...sent, ...superseded]);
    const plan = planCatchUp(held.filter((r) => !gone.has(String(r.id))).map(toCatchUpRow),
      { now: input.now, perHour: input.perHour, maxAgeDays: input.maxAgeDays });
    const expire = plan.filter((d) => d.action === 'expire').map((d) => d.id);
    const drop = plan.filter((d) => d.action === 'drop_late_event').map((d) => d.id);
    if (expire.length > 0) await cancelScheduledMessagesWhere({ id: expire }, 'auto_expired_stale', { statuses: ['paused'], transaction });
    if (drop.length > 0) await cancelScheduledMessagesWhere({ id: drop }, 'event_already_started', { statuses: ['paused'], transaction });
    const released = await releaseAt(plan.filter((d) => d.action === 'release'), input.restoredBy, transaction);

    const result = {
      already_restored: false, held: held.length, already_sent: sent.size, superseded: superseded.length,
      expired: expire.length, dropped_late_event: drop.length, released,
    };
    await insertKillSwitchLedger(KS_EVENTS.campaignRestored, input.campaignId === null ? 'system' : 'campaign', entityId,
      { activation_id: input.activationId, restored_by: input.restoredBy, ...result }, transaction);
    return result;
  });
}
