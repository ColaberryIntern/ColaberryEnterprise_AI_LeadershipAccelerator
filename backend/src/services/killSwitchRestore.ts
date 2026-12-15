/**
 * The ONLY way out for campaign messages held by the kill switch (stop-guard R2, plan X5 row
 * "R2 campaign queue rows", trace 2.10). A person previews, then restores from a reviewed list.
 * Turning the flag off releases nothing (design rule 4); this service is what a person uses.
 *
 * PREVIEW (read-only): per snapshot campaign, whether a person changed it during the stop
 * (status no longer `paused`, or `updated_at` differs from the snapshot), how many rows are held,
 * how many would expire (14-day limit from the original time) and how many late event
 * reminders would be dropped. Held rows with no campaign, or of a campaign outside the
 * snapshot, are listed too.
 *
 * RESTORE: refused while the switch is on or unreadable. Per listed campaign:
 *   1. skipped if already restored, or changed by a person (optionally its held rows are
 *      cancelled `kill_switch_not_restored` instead, never sent);
 *   2. `kill_switch_restore_started` is written, then `activateCampaign` (the governed gate,
 *      which itself refuses while the switch is on). A blocked activation stops that campaign;
 *   3. its held rows are released at a paced rate (`restoreHeldRows`).
 * A campaign outside the snapshot (an `observed` stop, D20) is released only if it is active
 * now. The no-campaign rows are released only when asked (`include_no_campaign`).
 * The ScheduledActionsProcessor agent the switch disabled is NOT re-enabled here; the answer
 * says so when it is still disabled, because restoring without it sends nothing.
 *
 * FAILURE PATHS: an activation that worked followed by a failed row transaction is finished by
 * running the restore again (the `restore_started` marker means the now-active campaign is not
 * mistaken for "changed by a person"). Each campaign is independent; one failure is reported and
 * the next campaign still runs. Nothing here sends.
 */
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../config/database';
import { readAutomatedSendStop } from './automatedSendStop';
import { activateCampaign } from './campaignService';
import { ActivationBlockedError } from './campaignActivationGate';
import { getSetting } from './settingsService';
import { resolveMaxAgeDays } from './scheduledActionPolicy';
import { classifyError } from '../utils/errorClassifier';
import { cancelScheduledMessagesWhere } from './scheduling/cancelScheduledMessage';
import { DEFAULT_CATCH_UP_PER_HOUR, MAX_CATCH_UP_PER_HOUR, MIN_CATCH_UP_PER_HOUR, planCatchUp } from './scheduling/killSwitchCatchUp';
import { HELD_ROW_SQL, KILL_SWITCH_BLOCKED_REASON, KS_EVENTS } from './scheduling/killSwitchHeld';
import { insertKillSwitchLedger } from './scheduling/killSwitchQueueHold';
import { restoreHeldRows, toCatchUpRow } from './scheduling/killSwitchRestoreRows';

const perHour = z.number().int().min(MIN_CATCH_UP_PER_HOUR).max(MAX_CATCH_UP_PER_HOUR);

export const RestorePreviewQuery = z.object({
  activation_id: z.string().uuid(),
  per_hour: z.coerce.number().pipe(perHour).optional(),
}).strict();

export const RestoreBody = z.object({
  activation_id: z.string().uuid(),
  campaign_ids: z.array(z.string().uuid()).max(500),
  include_no_campaign: z.boolean().optional(),
  per_hour: perHour.optional(),
  cancel_held_for_changed: z.boolean().optional(),
}).strict().refine((b) => b.campaign_ids.length > 0 || b.include_no_campaign === true, {
  message: 'campaign_ids must list at least one campaign, or include_no_campaign must be true',
});
export type RestoreRequest = z.infer<typeof RestoreBody>;

/** A refusal the route turns into its status code. */
export class RestoreRefusedError extends Error {
  constructor(readonly status: 400 | 404, message: string) {
    super(message);
    this.name = 'RestoreRefusedError';
  }
}

interface SnapshotCampaign { id: string; updated_at: string }
interface Snapshot { activationId: string; kind: string; campaigns: SnapshotCampaign[] }
interface CampaignRow { id: string; status: string; updated_at: Date | string }

async function loadSnapshot(activationId: string): Promise<Snapshot> {
  const rows = await sequelize.query<{ payload: { kind?: string; campaigns?: SnapshotCampaign[] } | null }>(
    `SELECT payload FROM event_ledger WHERE event_type = :type AND entity_id = :aid LIMIT 1`,
    { replacements: { type: KS_EVENTS.snapshot, aid: activationId }, type: QueryTypes.SELECT },
  );
  if (rows.length === 0) throw new RestoreRefusedError(404, 'No kill-switch snapshot has that activation_id');
  const p = rows[0].payload ?? {};
  return { activationId, kind: String(p.kind ?? 'activation'), campaigns: Array.isArray(p.campaigns) ? p.campaigns : [] };
}

async function loadMarkers(activationId: string): Promise<{ started: Set<string>; restored: Set<string> }> {
  const rows = await sequelize.query<{ event_type: string; entity_id: string }>(
    `SELECT event_type, entity_id FROM event_ledger WHERE event_type IN (:types) AND payload->>'activation_id' = :aid`,
    { replacements: { types: [KS_EVENTS.restoreStarted, KS_EVENTS.campaignRestored], aid: activationId }, type: QueryTypes.SELECT },
  );
  const started = new Set<string>(); const restored = new Set<string>();
  for (const r of rows) (r.event_type === KS_EVENTS.campaignRestored ? restored : started).add(String(r.entity_id));
  return { started, restored };
}

async function loadCampaigns(ids: string[]): Promise<Map<string, CampaignRow>> {
  if (ids.length === 0) return new Map();
  const rows = await sequelize.query<CampaignRow>(
    `SELECT id::text AS id, status, updated_at FROM campaigns WHERE id::text IN (:ids)`,
    { replacements: { ids }, type: QueryTypes.SELECT },
  );
  return new Map(rows.map((r) => [String(r.id), r]));
}

function sameInstant(a: Date | string, b: string): boolean {
  return new Date(a).getTime() === new Date(b).getTime();
}

/** True when a person (or anything) touched the campaign since the switch paused it. */
export function changedSinceSnapshot(camp: CampaignRow | undefined, snap: SnapshotCampaign, started: boolean): boolean {
  if (!camp) return true;
  if (started && camp.status === 'active') return false; // our own activation, resumed
  return camp.status !== 'paused' || !sameInstant(camp.updated_at, snap.updated_at);
}

async function processorAgentEnabled(): Promise<boolean | null> {
  try {
    const rows = await sequelize.query<{ enabled: boolean }>(
      `SELECT enabled FROM ai_agents WHERE agent_name = 'ScheduledActionsProcessor' LIMIT 1`, { type: QueryTypes.SELECT });
    return rows.length ? rows[0].enabled === true : null;
  } catch (err) {
    // Reported as unknown; the restore itself does not depend on it.
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'kill_switch.processor_agent_unreadable', outcome: 'failure', error_class: classifyError(err) }));
    return null;
  }
}

async function heldRowsOf(activationId: string): Promise<Array<{ id: string; campaign_id: string | null; scheduled_for: Date; metadata: Record<string, unknown> | null }>> {
  return sequelize.query(
    `SELECT id, campaign_id::text AS campaign_id, scheduled_for, metadata FROM scheduled_emails
      WHERE ${HELD_ROW_SQL} AND metadata->>'kill_switch_activation_id' = :aid`,
    { replacements: { aid: activationId }, type: QueryTypes.SELECT },
  );
}

/** Read-only preview of what a restore would do. */
export async function previewRestore(activationId: string, rate = DEFAULT_CATCH_UP_PER_HOUR) {
  const snap = await loadSnapshot(activationId);
  const { started, restored } = await loadMarkers(activationId);
  const held = await heldRowsOf(activationId);
  const maxAgeDays = resolveMaxAgeDays(await getSetting('scheduled_action_max_age_days'));
  const plan = new Map(planCatchUp(held.map(toCatchUpRow), { now: new Date(), perHour: rate, maxAgeDays }).map((d) => [d.id, d.action]));
  const tally = (cid: string | null) => {
    const rows = held.filter((r) => (r.campaign_id ?? null) === cid);
    return {
      held: rows.length,
      would_expire: rows.filter((r) => plan.get(String(r.id)) === 'expire').length,
      would_drop_late_event: rows.filter((r) => plan.get(String(r.id)) === 'drop_late_event').length,
    };
  };
  const inSnapshot = new Set(snap.campaigns.map((c) => String(c.id)));
  const others = [...new Set(held.map((r) => r.campaign_id).filter((c): c is string => c !== null && !inSnapshot.has(c)))];
  const campaigns = await loadCampaigns([...inSnapshot, ...others]);
  return {
    activation_id: activationId,
    kind: snap.kind,
    per_hour: rate,
    max_age_days: maxAgeDays,
    processor_agent_enabled: await processorAgentEnabled(),
    campaigns: snap.campaigns.map((s) => {
      const c = campaigns.get(String(s.id));
      return {
        campaign_id: String(s.id), status: c?.status ?? 'missing', restored: restored.has(String(s.id)),
        changed_by_person: changedSinceSnapshot(c, s, started.has(String(s.id))), ...tally(String(s.id)),
      };
    }),
    outside_snapshot: others.map((cid) => ({ campaign_id: cid, status: campaigns.get(cid)?.status ?? 'missing', restored: restored.has(cid), ...tally(cid) })),
    no_campaign: { restored: restored.has('no_campaign'), ...tally(null) },
  };
}

export type CampaignRestoreOutcome = { campaign_id: string | null; status: string } & Record<string, unknown>;

async function restoreOne(
  req: RestoreRequest, snap: Snapshot, markers: { started: Set<string>; restored: Set<string> },
  camp: CampaignRow | undefined, cid: string, by: string, rows: { perHour: number; maxAgeDays: number; now: Date },
): Promise<CampaignRestoreOutcome> {
  if (markers.restored.has(cid)) return { campaign_id: cid, status: 'already_restored' };
  const snapEntry = snap.campaigns.find((c) => String(c.id) === cid);
  if (!snapEntry) {
    if (camp?.status !== 'active') return { campaign_id: cid, status: 'not_in_snapshot_and_not_active', current_status: camp?.status ?? 'missing' };
  } else if (changedSinceSnapshot(camp, snapEntry, markers.started.has(cid))) {
    if (!req.cancel_held_for_changed) return { campaign_id: cid, status: 'changed_by_person', current_status: camp?.status ?? 'missing' };
    const cancelled = await cancelScheduledMessagesWhere(
      { campaign_id: cid, status: 'paused', metadata: { blocked_reason: KILL_SWITCH_BLOCKED_REASON, kill_switch_activation_id: snap.activationId } } as never,
      'kill_switch_not_restored', { statuses: ['paused'] });
    return { campaign_id: cid, status: 'changed_by_person_cancelled', cancelled };
  } else if (camp?.status === 'paused') {
    if (!markers.started.has(cid)) {
      await insertKillSwitchLedger(KS_EVENTS.restoreStarted, 'campaign', cid, { activation_id: snap.activationId, restored_by: by });
    }
    try {
      await activateCampaign(cid);
    } catch (err) {
      if (err instanceof ActivationBlockedError) return { campaign_id: cid, status: 'activation_blocked', blockers: err.report.blockers };
      return { campaign_id: cid, status: 'activation_failed', error_class: classifyError(err) };
    }
  }
  const result = await restoreHeldRows({ activationId: snap.activationId, campaignId: cid, restoredBy: by, ...rows });
  return { campaign_id: cid, status: result.already_restored ? 'already_restored' : 'restored', ...result };
}

/** Restore the listed campaigns. Throws RestoreRefusedError while the switch is on/unreadable. */
export async function restoreCampaigns(req: RestoreRequest, restoredBy: string) {
  const stop = await readAutomatedSendStop('kill_switch_restore');
  if (stop.stopped) {
    throw new RestoreRefusedError(400, stop.cause === 'flag_on'
      ? 'The kill switch is on. Turn it off before restoring held messages.'
      : 'The kill switch could not be read. Nothing was restored.');
  }
  const snap = await loadSnapshot(req.activation_id);
  const markers = await loadMarkers(req.activation_id);
  const campaigns = await loadCampaigns(req.campaign_ids);
  const rows = {
    perHour: req.per_hour ?? DEFAULT_CATCH_UP_PER_HOUR,
    maxAgeDays: resolveMaxAgeDays(await getSetting('scheduled_action_max_age_days')),
    now: new Date(),
  };
  const results: CampaignRestoreOutcome[] = [];
  for (const cid of req.campaign_ids) {
    try {
      results.push(await restoreOne(req, snap, markers, campaigns.get(cid), cid, restoredBy, rows));
    } catch (err) {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'kill_switch.restore_failed', outcome: 'failure', error_class: classifyError(err), context: { activation_id: req.activation_id, campaign_id: cid } }));
      results.push({ campaign_id: cid, status: 'failed', error_class: classifyError(err) });
    }
  }
  if (req.include_no_campaign) {
    const r = await restoreHeldRows({ activationId: snap.activationId, campaignId: null, restoredBy, ...rows });
    results.push({ campaign_id: null, status: r.already_restored ? 'already_restored' : 'restored', ...r });
  }
  const enabled = await processorAgentEnabled();
  return {
    activation_id: req.activation_id,
    per_hour: rows.perHour,
    results,
    processor_agent_enabled: enabled,
    ...(enabled === false ? { warning: 'processor agent still disabled: nothing restored is sent until a person re-enables ScheduledActionsProcessor' } : {}),
  };
}
