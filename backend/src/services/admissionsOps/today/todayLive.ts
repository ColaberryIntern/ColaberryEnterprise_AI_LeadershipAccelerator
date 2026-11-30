/**
 * Today on live data (AO5.2). Built from today's alerts (AO5.1), the current target (targets.ts), the four period
 * counts (funnel.ts) and the stored system freshness. Nothing here is invented, so `sample` is false.
 *
 *   queue    today's open alerts, as queue items: why = the alert's reason; systems checked = the alert's own list;
 *            pulled_at = the oldest last-good sync among them; down = those down right now (shown as possibly out of date)
 *   checks   every trigger that did not check anything today (suppressed, needs a system) or has not run yet today
 *   target   null when no target covers today; otherwise planTarget over confirmed paid, with who set it and when
 *
 * Pure assembly (assembleToday) is separate from the reads (buildTodayLive) so it is tested without a database.
 */
import AdmissionsOpsAlert from '../../../models/AdmissionsOpsAlert';
import AdmissionsOpsAlertRun from '../../../models/AdmissionsOpsAlertRun';
import { centralDay } from '../alerts/alertEngine';
import { TRIGGERS } from '../alerts/triggers';
import { readSystems } from '../sources/freshnessService';
import { planTarget } from '../targetMath';
import { MAY_DO, SECTION_DEFS } from '../todayFixture';
import { SystemId, type QueueItem, type SystemState, type TodayPayload, type TriggerCheck } from '../todaySchema';
import { readFunnel, type FunnelCounts } from './funnel';
import { currentTarget, type TargetRow } from './targets';

export interface AlertIn { id: string; trigger: string; section: string; subject_kind: 'student' | 'group'; subject_ref: string; subject_label: string; reason: string; systems_checked: Array<{ system: string }> }
export interface RunIn { trigger: string; outcome: string; detail: string | null; ran_at: Date | string }

/** What a person does next, per trigger, and whether that needs an approval (a group needs a bulk approval). */
const NEXT: Record<string, { step: string; approval: QueueItem['approval']; when: QueueItem['when'] }> = {
  paid_not_activated: { step: 'Check the enrollment, then turn on access or assign a cohort.', approval: 'needs_approval', when: 'today' },
  registered_unpaid: { step: 'Review the list and prepare a follow-up for approval.', approval: 'bulk_needs_approval', when: 'today' },
  payment_failure: { step: 'Check the payment in PaySimple and prepare a note to the student for approval.', approval: 'needs_approval', when: 'today' },
  inactivity: { step: 'Prepare a check-in for approval.', approval: 'needs_approval', when: 'this_week' },
  upcoming_renewal: { step: 'Confirm how the renewal will be collected.', approval: 'read_only', when: 'this_week' },
};
const LABEL = new Map(TRIGGERS.map((t) => [t.id, t.label]));
const SYSTEM_IDS = new Set<string>(SystemId.options);
const SECTION_IDS = new Set<string>(SECTION_DEFS.map((d) => d.id));

export function toQueueItem(a: AlertIn, systems: SystemState[]): QueueItem | null {
  const checked = a.systems_checked.map((s) => s.system).filter((s): s is SystemId => SYSTEM_IDS.has(s));
  if (!checked.length || !SECTION_IDS.has(a.section)) return null; // a row that breaks the contract is skipped, never guessed
  const byId = new Map(systems.map((s) => [s.id, s]));
  const times = checked.map((id) => byId.get(id)?.synced_at ?? null);
  const next = NEXT[a.trigger] ?? { step: 'Review it.', approval: 'read_only' as const, when: 'today' as const };
  return {
    id: a.id, section: a.section as QueueItem['section'], when: next.when, trigger: LABEL.get(a.trigger) ?? a.trigger,
    subject: { kind: a.subject_kind, label: a.subject_label, ref: a.subject_kind === 'student' ? a.subject_ref : null },
    why: a.reason, systems_checked: checked, next_step: next.step,
    approval: a.subject_kind === 'group' && next.approval !== 'read_only' ? 'bulk_needs_approval' : next.approval,
    pulled_at: times.includes(null) ? null : (times as string[]).reduce((x, y) => (x < y ? x : y)),
    down_systems: checked.filter((id) => byId.get(id)?.status === 'down'),
  };
}

export function triggerChecks(runs: RunIn[]): TriggerCheck[] {
  const byTrigger = new Map(runs.map((r) => [r.trigger, r]));
  return TRIGGERS.flatMap((t): TriggerCheck[] => {
    const r = byTrigger.get(t.id);
    if (!r) return [{ trigger: t.id, label: t.label, outcome: 'not_run', detail: 'has not run yet today' }];
    if (r.outcome === 'suppressed' || r.outcome === 'needs_system') return [{ trigger: t.id, label: t.label, outcome: r.outcome, detail: r.detail ?? '' }];
    return [];
  });
}

/** Whole days from today to the period's end, inclusive (the last day counts). At least 1. */
export function daysLeft(today: string, endsOn: string): number {
  return Math.max(1, Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1);
}

export function assembleToday(input: { now: Date; alerts: AlertIn[]; runs: RunIn[]; systems: SystemState[]; target: TargetRow | null; funnel: FunnelCounts | null }): TodayPayload {
  const { now, systems, target, funnel } = input;
  const queue = input.alerts.map((a) => toQueueItem(a, systems)).filter((q): q is QueueItem => q !== null);
  const today = queue.filter((q) => q.when === 'today');
  const first = today[0] ?? queue[0] ?? null;
  const day = centralDay(now);
  const ranAt = input.runs.map((r) => new Date(r.ran_at).toISOString()).sort().pop() ?? null;
  return {
    sample: false,
    generated_at: now.toISOString(),
    briefing: {
      headline: ranAt ? `${today.length} ${today.length === 1 ? 'thing needs' : 'things need'} you today.` : 'The alert check has not run yet today.',
      start_with: first ? `${first.trigger}: ${first.subject.label}` : null,
      detail: 'Read from the connected systems. Nothing has been sent.',
    },
    target: target && funnel ? {
      target: target.target, confirmed_paid: funnel.confirmed_paid, days_left: daysLeft(day, target.ends_on), assumed_rate: target.assumed_rate,
      ...planTarget(target.target, funnel.confirmed_paid, daysLeft(day, target.ends_on), target.assumed_rate),
      source: 'app_colaberry', pulled_at: now.toISOString(), period_label: target.label, ends_on: target.ends_on, set_by: target.set_by, set_at: target.set_at,
    } : null,
    funnel: funnel ? { ...funnel, source: 'app_colaberry', pulled_at: now.toISOString() } : null,
    checks: triggerChecks(input.runs),
    alerts_checked_at: ranAt,
    sections: SECTION_DEFS.map((d) => ({ ...d, count: queue.filter((q) => q.section === d.id).length })),
    queue,
    may_do: MAY_DO,
    systems,
    systems_source: 'live',
  };
}

export async function buildTodayLive(now: Date = new Date()): Promise<TodayPayload> {
  const day = centralDay(now);
  const [alerts, runs, fresh, target] = await Promise.all([
    AdmissionsOpsAlert.findAll({ where: { alert_day: day, status: 'open' }, order: [['section', 'ASC'], ['created_at', 'ASC']], limit: 500 }),
    AdmissionsOpsAlertRun.findAll({ where: { run_day: day } }),
    readSystems(now),
    currentTarget(day),
  ]);
  const systems: SystemState[] = fresh.map(({ id, name, record_for, status, synced_at }) => ({ id, name, record_for, status, synced_at }));
  const funnel = target ? await readFunnel(target.starts_on, target.ends_on, now) : null;
  return assembleToday({ now, alerts: alerts.map((a) => a.get({ plain: true }) as AlertIn), runs: runs.map((r) => r.get({ plain: true }) as RunIn), systems, target, funnel });
}
