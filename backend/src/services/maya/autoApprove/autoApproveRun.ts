import { QueryTypes } from 'sequelize';
import type { OutboundDecisionResult } from '../mayaOutboundQueue';
import type { EvidenceStanding } from '../sendEmailEvidenceFloor';
import { effectivePacing, inSendWindow, type StricterPacing } from '../outboundPacing';
import { centralClock, centralDayBounds, formatCentral } from '../centralTime';
import {
  AUTO_APPROVE_DECIDER, scheduleDialsOf, stricterPacingOf, trip, type AutoApproveSettings, type TripReason,
} from './autoApproveSettings';
import { WEEKDAY_NAMES, isActiveDay, isCheckTick, slotIsOpen } from './autoApproveSchedule';
import { evaluateEligibility, type AutoApproveCandidate, type IneligibleReason } from './autoApproveEligibility';

/**
 * One tick of Explorer Growth auto-approval. Scheduled every minute, 8:00-18:59 Central, from
 * `mayaAutoApproveCrons.ts` (agent `MayaExplorerAutoApprove`, pausable from Admin > Agents). Every
 * minute since Ali chose Explorer auto-sends "1 minute apart" (2026-12-26).
 *
 * AT MOST ONE MESSAGE PER TICK, under a Postgres advisory lock, because production runs three
 * scheduler instances and without the lock three could each pass the 5-minute gap check before any
 * of them had sent. With it, one instance works and the others skip.
 *
 * The order is the safety argument:
 *   1. lock, or skip
 *   2. off (or tripped) -> nothing
 *   3. TRIPWIRES over the auto-sends of the last 7 days (or since it was switched on, if later):
 *      failed sends, or recipients who have since unsubscribed / bounced / been marked do-not-contact,
 *      reaching `tripPercent` of those sends (never fewer than 1) switch it OFF and keep the reason.
 *      A person switching it back on is the only way to clear that.
 *   4. the evidence floor (20 decisions, 5 rejections, people only) must still be met
 *   5. outside the window, not a send day, not a check tick, today's auto cap reached, or today's
 *      next spread-out slot not open yet -> nothing (autoApproveSchedule.ts)
 *   6. the person who has waited longest first (never sent, then oldest last send), skipping anyone
 *      inside the per-person cadence: eligibility rules, then the Explorer send guards read-only,
 *      then `autoApproveExplorerOutbound`, which re-runs pacing and delivers through every guard
 *   7. copyMode 'each': a copy to the reviewer, sent once per message ('digest' sends one a day,
 *      autoApproveDigest.ts)
 *
 * Failure handling: a thrown error anywhere is logged and the tick ends; the next tick starts clean.
 * Nothing is retried within a tick, and a delivery that fails trips the switch on the next pass.
 */

export type TickOutcome =
  | 'skipped_lock' | 'off' | 'tripped' | 'floor_not_met' | 'outside_window' | 'daily_cap_reached'
  | 'not_a_send_day' | 'not_a_check_tick' | 'waiting_for_slot'
  | 'nothing_eligible' | 'paced' | 'sent' | 'would_send' | 'delivery_failed';

export interface TickResult {
  outcome: TickOutcome;
  approvalId?: string;
  trip?: TripReason;
  /** How many candidates were turned away, by reason, so a quiet tick explains itself. */
  skipped?: Partial<Record<IneligibleReason | 'send_guard' | 'person_cadence', number>>;
}

export interface AutoApproveRunDeps {
  now: () => Date;
  withLock: <T>(fn: () => Promise<T>) => Promise<{ acquired: boolean; value?: T }>;
  settings: () => Promise<AutoApproveSettings>;
  saveSettings: (s: AutoApproveSettings) => Promise<void>;
  standing: () => Promise<EvidenceStanding>;
  /** Auto-decided rows since `since`: the failed ones, and the lead ids that were sent to. */
  autoOutcomesSince: (since: Date) => Promise<{ failedIds: string[]; sentLeadIds: number[] }>;
  /** Of these leads, the ones that MIGHT be unsendable now (a cheap superset); each is then checked exactly. */
  suspectLeads: (leadIds: number[]) => Promise<number[]>;
  sendable: (leadId: number) => Promise<{ sendable: boolean; reason?: string }>;
  autoSentToday: (now: Date) => Promise<number>;
  /** Pending Explorer email, longest-waiting person first, nobody contacted within `perPersonDays`. */
  candidates: (maxAgeHours: number, now: Date, perPersonDays: number) => Promise<AutoApproveCandidate[]>;
  guardBlock: (c: AutoApproveCandidate) => Promise<string | null>;
  /** `stricter` is the pacing dials; the queue's pacing check clamps them so they can only tighten. */
  approve: (id: string, note: string, stricter: StricterPacing) => Promise<OutboundDecisionResult>;
  sendCopy: (approvalId: string, to: string) => Promise<void>;
  log: (event: string, outcome: 'success' | 'failure', context: Record<string, unknown>) => void;
}

const CANDIDATE_LIMIT = 25;
const STOP_REFUSALS = new Set(['sending_too_soon', 'daily_ceiling_reached', 'outside_send_window']);

/** How many bad outcomes trip it: `percent` of the attempts, rounded up, never fewer than 1. */
export function tripThreshold(attempts: number, percent: number): number {
  return Math.max(1, Math.ceil((Math.max(0, attempts) * Math.max(0, percent)) / 100));
}

const TRIP_LOOKBACK_MS = 7 * 86_400_000;

export function leadIdOfRef(ref: string): number | null {
  const n = Number(String(ref || '').replace(/^lead:/, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function tripAndSave(deps: AutoApproveRunDeps, s: AutoApproveSettings, reason: TripReason, detail: string): Promise<TickResult> {
  await deps.saveSettings(trip(s, reason, detail, deps.now()));
  deps.log('maya_auto_approve_tripped', 'failure', { reason, detail });
  return { outcome: 'tripped', trip: reason };
}

async function tick(deps: AutoApproveRunDeps, dryRun: boolean): Promise<TickResult> {
  const s = await deps.settings();
  if (!s.enabled) return { outcome: 'off' };
  const now = deps.now();

  // 3. Tripwires, over the last 7 days of auto-sends (or since it was switched on, if later).
  const enabledAt = s.enabledAt ? new Date(s.enabledAt).getTime() : now.getTime();
  const since = new Date(Math.max(enabledAt, now.getTime() - TRIP_LOOKBACK_MS));
  const outcomes = await deps.autoOutcomesSince(since);
  const threshold = tripThreshold(outcomes.failedIds.length + outcomes.sentLeadIds.length, s.tripPercent);
  if (outcomes.failedIds.length >= threshold) {
    return tripAndSave(deps, s, 'auto_send_failed', `${outcomes.failedIds.length} failed (threshold ${threshold}), first approval ${outcomes.failedIds[0]}`);
  }
  const unsendable: string[] = [];
  for (const leadId of await deps.suspectLeads([...new Set(outcomes.sentLeadIds)])) {
    const v = await deps.sendable(leadId);
    if (!v.sendable) unsendable.push(`lead ${leadId}: ${v.reason ?? 'not sendable'}`);
    if (unsendable.length >= threshold) {
      return tripAndSave(deps, s, 'recipient_became_unsendable', `${unsendable.length} (threshold ${threshold}), first ${unsendable[0]}`);
    }
  }

  // 4. The floor is re-read every tick: switched on is not the same as still entitled.
  if (!(await deps.standing()).meetsFloor) return { outcome: 'floor_not_met' };

  // 5. Cheap global stops before reading any message.
  const pacing = stricterPacingOf(s);
  const dials = scheduleDialsOf(s);
  if (!inSendWindow(centralClock(now).hour, effectivePacing(pacing))) return { outcome: 'outside_window' };
  if (!isActiveDay(now, dials.activeDays)) return { outcome: 'not_a_send_day' };
  if (!isCheckTick(now, dials.windowStartHour, dials.checkEveryMinutes)) return { outcome: 'not_a_check_tick' };
  const sentToday = await deps.autoSentToday(now);
  if (sentToday >= s.dailyCap) return { outcome: 'daily_cap_reached' };
  if (!slotIsOpen(now, sentToday, dials)) return { outcome: 'waiting_for_slot' };

  // 6. Newest first.
  const skipped: NonNullable<TickResult['skipped']> = {};
  const bump = (k: keyof typeof skipped) => { skipped[k] = (skipped[k] ?? 0) + 1; };
  for (const c of await deps.candidates(s.maxAgeHours, now, s.perPersonDays)) {
    const e = evaluateEligibility(c, s, now);
    if (!e.eligible) { bump(e.reason as IneligibleReason); continue; }
    if (await deps.guardBlock(c)) { bump('send_guard'); continue; }
    if (dryRun) return { outcome: 'would_send', approvalId: c.id, skipped };

    const note = `auto-approved ${formatCentral(now)}: daily cap ${s.dailyCap}, max age ${s.maxAgeHours}h, min score ${s.minScore}, `
      + `gap ${s.minGapMinutes}m, per person ${s.perPersonDays}d, window ${s.windowStartHour}:00-${s.windowEndHour}:00, `
      + `days ${s.activeDays.map((d) => WEEKDAY_NAMES[d]).join('/') || 'none'}, check every ${s.checkEveryMinutes}m, `
      + `${s.spreadEvenly ? 'spread evenly' : 'not spread'}, copies ${s.copyToReviewer ? s.copyMode : 'off'}`;
    const r = await deps.approve(c.id, note, pacing);
    if (r.ok) {
      deps.log('maya_auto_approve_sent', 'success', { id: c.id, recipient_ref: c.recipient_ref });
      if (s.copyToReviewer && s.copyMode === 'each') {
        try { await deps.sendCopy(c.id, s.copyTo); } catch (err: unknown) {
          // The person has their email; a missing copy is logged, never turned into a failure.
          deps.log('maya_auto_approve_copy_failed', 'failure', { id: c.id, error_class: err instanceof Error ? err.name : 'UnknownError' });
        }
      }
      return { outcome: 'sent', approvalId: c.id, skipped };
    }
    if (r.status === 'failed' || r.status === 'withdrawn') {
      // Delivery was attempted and did not complete. Stop now rather than on the next tick.
      if (r.status === 'failed') await tripAndSave(deps, s, 'auto_send_failed', `approval ${c.id}`);
      return { outcome: 'delivery_failed', approvalId: c.id, skipped };
    }
    if (r.refusal === 'person_contacted_too_recently') { bump('person_cadence'); continue; }
    if (r.refusal && STOP_REFUSALS.has(r.refusal)) return { outcome: 'paced', approvalId: c.id, skipped };
    bump('send_guard');
  }
  return { outcome: 'nothing_eligible', skipped };
}

/** One tick. `dryRun` evaluates everything and sends nothing (used to verify a deploy). */
export async function runAutoApproveTick(
  opts: { dryRun?: boolean } = {}, deps: AutoApproveRunDeps = defaultDeps(),
): Promise<TickResult> {
  const locked = await deps.withLock(() => tick(deps, opts.dryRun === true));
  const result = locked.acquired ? (locked.value as TickResult) : { outcome: 'skipped_lock' as const };
  deps.log('maya_auto_approve_tick', 'success', { ...result, dry_run: opts.dryRun === true });
  return result;
}

/* ── Production wiring. Lazy imports keep this module out of the approve path's import graph. ── */

const LOCK_KEY = 'maya_explorer_auto_approve';

function defaultDeps(): AutoApproveRunDeps {
  const db = async () => (await import('../../../config/database')).sequelize;
  return {
    now: () => new Date(),
    withLock: async (fn) => {
      const sequelize = await db();
      // A transaction-scoped advisory lock: released when the transaction ends, even if the work throws.
      return sequelize.transaction(async (t) => {
        const [row] = await sequelize.query<{ got: boolean }>(
          'SELECT pg_try_advisory_xact_lock(hashtext(:k)) AS got',
          { type: QueryTypes.SELECT, replacements: { k: LOCK_KEY }, transaction: t },
        );
        if (!row?.got) return { acquired: false };
        return { acquired: true, value: await fn() };
      });
    },
    settings: async () => (await import('./autoApproveSettings')).readAutoApproveSettings(),
    saveSettings: async (s) => (await import('./autoApproveSettings')).writeAutoApproveSettings(s),
    standing: async () => (await import('../sendEmailEvidenceFloor')).readSendEmailEvidence(),
    autoOutcomesSince: async (since) => {
      const rows = await (await db()).query<{ id: string; status: string; recipient_ref: string }>(
        `SELECT id::text, status, recipient_ref FROM maya_outbound_approvals
          WHERE decided_by = :d AND decided_at >= :since`,
        { type: QueryTypes.SELECT, replacements: { d: AUTO_APPROVE_DECIDER, since } },
      );
      return {
        failedIds: rows.filter((r) => r.status === 'failed').map((r) => r.id),
        sentLeadIds: rows.filter((r) => r.status === 'sent').map((r) => leadIdOfRef(r.recipient_ref)).filter((n): n is number => n !== null),
      };
    },
    suspectLeads: async (leadIds) => {
      if (leadIds.length === 0) return [];
      // A superset of checkLeadSendable's refusals (any standing unsubscribe event, whatever its
      // channel), so nothing it would refuse is missed; the exact check then runs on these few.
      const rows = await (await db()).query<{ id: number }>(
        `SELECT l.id FROM leads l
          WHERE l.id IN (:ids)
            AND (l.status IN ('unsubscribed', 'dnd', 'bounced')
                 OR EXISTS (SELECT 1 FROM unsubscribe_events u WHERE u.lead_id = l.id AND u.withdrawn_at IS NULL))`,
        { type: QueryTypes.SELECT, replacements: { ids: leadIds } },
      );
      return rows.map((r) => Number(r.id));
    },
    sendable: async (leadId) => (await import('../../communicationSafetyService')).checkLeadSendable(leadId, 'email'),
    autoSentToday: async (now) => {
      const { start, end } = centralDayBounds(now);
      const [r] = await (await db()).query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM maya_outbound_approvals
          WHERE decided_by = :d AND status IN ('sending', 'sent') AND decided_at >= :start AND decided_at < :end`,
        { type: QueryTypes.SELECT, replacements: { d: AUTO_APPROVE_DECIDER, start, end } },
      );
      return Number(r?.n ?? 0);
    },
    candidates: async (maxAgeHours, now, perPersonDays) => {
      const after = new Date(now.getTime() - maxAgeHours * 3_600_000);
      const personCutoff = new Date(now.getTime() - perPersonDays * 86_400_000);
      return (await db()).query<AutoApproveCandidate>(
        // One grouped pass for everyone's last send: measured on production 2026-12-26 at 34 ms,
        // against ~1 s for a per-row lookup over 1,483 pending rows, every minute.
        `WITH last_sent AS (
           SELECT lower(recipient_address) AS addr, MAX(delivered_at) AS last FROM maya_outbound_approvals
            WHERE status = 'sent' GROUP BY 1)
         SELECT a.id::text AS id, a.composed_by, a.status, a.channel, a.created_at, a.expires_at, a.subject, a.body,
                a.correlation_id, a.recipient_ref, s.status AS draft_status, s.metadata->'quality_gate' AS quality_gate,
                sc.percent AS score
           FROM maya_outbound_approvals a
           LEFT JOIN scheduled_emails s ON s.id::text = a.correlation_id
           LEFT JOIN maya_outbound_shadow_scores sc ON sc.approval_id = a.id
           LEFT JOIN last_sent ls ON ls.addr = lower(a.recipient_address)
          WHERE a.status = 'pending_approval' AND a.composed_by LIKE 'explorer_growth:%'
            AND a.channel = 'email' AND a.created_at > :after
            AND (ls.last IS NULL OR ls.last <= :personCutoff)
          ORDER BY ls.last ASC NULLS FIRST, a.created_at DESC
          LIMIT ${CANDIDATE_LIMIT}`,
        { type: QueryTypes.SELECT, replacements: { after, personCutoff } },
      );
    },
    guardBlock: async (c) => (await import('../../explorerGrowth/send/explorerSendGuards')).explorerSendBlock(c),
    approve: async (id, note, stricter) => (await import('../mayaOutboundQueue')).autoApproveExplorerOutbound(id, note, undefined, stricter),
    sendCopy: async (id, to) => (await import('./autoApproveCopy')).sendReviewerCopy(id, to),
    log: (event, outcome, context) => console.log(JSON.stringify({
      timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'warn' : 'info',
      service: 'maya', event, outcome, context,
    })),
  };
}
