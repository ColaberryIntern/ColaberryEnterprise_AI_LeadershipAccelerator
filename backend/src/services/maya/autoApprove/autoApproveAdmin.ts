import { QueryTypes } from 'sequelize';
import type { EvidenceStanding } from '../sendEmailEvidenceFloor';
import {
  AUTO_APPROVE_DECIDER, AUTO_APPROVE_DEFAULTS, AUTO_APPROVE_LIMITS, applyUpdate, loosens, scheduleDialsOf, trip,
  type AutoApproveSettings, type AutoApproveUpdate,
} from './autoApproveSettings';
import { plannedSendTimes } from './autoApproveSchedule';

/**
 * What the admin screen reads and does: the dials, why the switch is locked (if it is), today's
 * count, the recent auto-sends, and the three writes (change dials, switch on, flag a send).
 *
 * AUTHORITY. Making sending MORE permissive (switching on, a higher cap, an older max age, a lower
 * score, no copy) is Ali's (or a super_admin's), the same split Maya's capability dial uses.
 * Making it LESS permissive is any admin's: anyone who sees a problem can stop it.
 *
 * PRECONDITIONS to switch on, each a 409 with the reason: the evidence floor (Ali's option A), the
 * global kill switch off, and Explorer Growth sending on (otherwise nothing could be approved).
 */

export interface AutoApproveRecent {
  id: string;
  subject: string | null;
  recipient_ref: string;
  status: string;
  decided_at: string | null;
  delivered_at: string | null;
}

export interface AutoApproveStatus {
  settings: AutoApproveSettings;
  limits: typeof AUTO_APPROVE_LIMITS;
  defaults: AutoApproveSettings;
  standing: EvidenceStanding;
  /** Null when the switch may be turned on now; otherwise the sentence saying why not. */
  locked_reason: string | null;
  auto_sent_today: number;
  /** The earliest Central time each of the day's sends may go, from the saved dials: "8:00 AM", ... */
  planned_send_times: string[];
  recent: AutoApproveRecent[];
}

export interface AutoApproveAdminDeps {
  now: () => Date;
  settings: () => Promise<AutoApproveSettings>;
  saveSettings: (s: AutoApproveSettings, by: string) => Promise<void>;
  standing: () => Promise<EvidenceStanding>;
  killSwitchOn: () => Promise<boolean>;
  explorerSendOn: () => Promise<boolean>;
  autoSentToday: (now: Date) => Promise<number>;
  recent: () => Promise<AutoApproveRecent[]>;
  isAutoDecided: (approvalId: string) => Promise<boolean>;
}

export type AdminRefusal = 'needs_ali' | 'floor_not_met' | 'kill_switch_on' | 'explorer_send_off' | 'not_an_auto_send';

export type AdminResult =
  | { ok: true; settings: AutoApproveSettings }
  | { ok: false; refusal: AdminRefusal; message: string; standing?: EvidenceStanding };

async function lockedReason(deps: AutoApproveAdminDeps, standing: EvidenceStanding): Promise<string | null> {
  if (!standing.meetsFloor) {
    return `Locked until the evidence floor is met: ${standing.decisions} of ${standing.floor.decisions} decisions and `
      + `${standing.rejections} of ${standing.floor.rejections} rejections, decided one at a time in the queue.`;
  }
  if (await deps.killSwitchOn()) return 'The global kill switch is on. Nothing can send until it is off.';
  if (!(await deps.explorerSendOn())) return 'Explorer Growth sending is off, so there is nothing to approve.';
  return null;
}

export async function readAutoApproveStatus(deps: AutoApproveAdminDeps = defaultDeps()): Promise<AutoApproveStatus> {
  const [settings, standing, today, recent] = await Promise.all([
    deps.settings(), deps.standing(), deps.autoSentToday(deps.now()), deps.recent(),
  ]);
  return {
    settings, limits: AUTO_APPROVE_LIMITS, defaults: AUTO_APPROVE_DEFAULTS, standing,
    locked_reason: await lockedReason(deps, standing), auto_sent_today: today,
    planned_send_times: plannedSendTimes(scheduleDialsOf(settings)), recent,
  };
}

export async function updateAutoApprove(
  update: AutoApproveUpdate, by: string, byIsAli: boolean, deps: AutoApproveAdminDeps = defaultDeps(),
): Promise<AdminResult> {
  const current = await deps.settings();
  if (loosens(current, update) && !byIsAli) {
    return { ok: false, refusal: 'needs_ali', message: 'Only Ali can make auto-approval more permissive. Anyone can make it stricter or switch it off.' };
  }
  if (update.enabled === true && !current.enabled) {
    const standing = await deps.standing();
    if (!standing.meetsFloor) {
      return { ok: false, refusal: 'floor_not_met', message: (await lockedReason(deps, standing)) as string, standing };
    }
    if (await deps.killSwitchOn()) return { ok: false, refusal: 'kill_switch_on', message: 'The global kill switch is on.' };
    if (!(await deps.explorerSendOn())) return { ok: false, refusal: 'explorer_send_off', message: 'Explorer Growth sending is off.' };
  }
  const next = applyUpdate(current, update, by, deps.now());
  await deps.saveSettings(next, by);
  return { ok: true, settings: next };
}

/** The reviewer did not like an auto-sent message: switch auto-approval off and keep why. */
export async function flagAutoSend(approvalId: string, by: string, deps: AutoApproveAdminDeps = defaultDeps()): Promise<AdminResult> {
  if (!(await deps.isAutoDecided(approvalId))) {
    return { ok: false, refusal: 'not_an_auto_send', message: 'That message was not sent by auto-approval.' };
  }
  const next = trip(await deps.settings(), 'flagged_by_reviewer', `approval ${approvalId}, flagged by ${by}`, deps.now());
  await deps.saveSettings(next, by);
  return { ok: true, settings: next };
}

function defaultDeps(): AutoApproveAdminDeps {
  const db = async () => (await import('../../../config/database')).sequelize;
  const truthy = (v: unknown) => v === true || v === 'true';
  return {
    now: () => new Date(),
    settings: async () => (await import('./autoApproveSettings')).readAutoApproveSettings(),
    saveSettings: async (s, by) => (await import('./autoApproveSettings')).writeAutoApproveSettings(s, by),
    standing: async () => (await import('../sendEmailEvidenceFloor')).readSendEmailEvidence(),
    // Unreadable counts as ON: an unknown is not permission to switch sending on.
    killSwitchOn: async () => {
      try { return truthy(await (await import('../../settingsService')).getSetting('system_kill_switch')); } catch { return true; }
    },
    explorerSendOn: async () => truthy(await (await import('../../settingsService')).getSetting('explorer_growth_send_enabled')),
    autoSentToday: async (now) => {
      const { centralDayBounds } = await import('../centralTime');
      const { start, end } = centralDayBounds(now);
      const [r] = await (await db()).query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM maya_outbound_approvals
          WHERE decided_by = :d AND status IN ('sending', 'sent') AND decided_at >= :start AND decided_at < :end`,
        { type: QueryTypes.SELECT, replacements: { d: AUTO_APPROVE_DECIDER, start, end } },
      );
      return Number(r?.n ?? 0);
    },
    recent: async () => (await db()).query<AutoApproveRecent>(
      `SELECT id::text AS id, subject, recipient_ref, status, decided_at, delivered_at FROM maya_outbound_approvals
        WHERE decided_by = :d ORDER BY decided_at DESC LIMIT 20`,
      { type: QueryTypes.SELECT, replacements: { d: AUTO_APPROVE_DECIDER } },
    ),
    isAutoDecided: async (id) => {
      const [r] = await (await db()).query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM maya_outbound_approvals WHERE id::text = :id AND decided_by = :d`,
        { type: QueryTypes.SELECT, replacements: { id, d: AUTO_APPROVE_DECIDER } },
      );
      return Number(r?.n ?? 0) > 0;
    },
  };
}
