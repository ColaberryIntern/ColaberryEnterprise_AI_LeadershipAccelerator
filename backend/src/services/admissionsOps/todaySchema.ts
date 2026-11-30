/**
 * The Today payload contract for the Admissions & Ops Command Center (AO2.1, kit SPEC 4.1).
 * Validated at the route boundary (sendValidated) and in tests. Every figure carries a source and a pull time;
 * a source can be down, and the payload says so rather than presenting stale numbers as current.
 */
import { z } from 'zod';

export const SourceStatus = z.enum(['ok', 'stale', 'down', 'not_connected']);
export type SourceStatus = z.infer<typeof SourceStatus>;

export const SystemId = z.enum(['ghl', 'app_colaberry', 'retool', 'tfc', 'paysimple', 'gmail', 'zendesk', 'sheets']);
export type SystemId = z.infer<typeof SystemId>;

export const SectionId = z.enum(['admissions', 'communications', 'students', 'payments', 'compliance', 'events']);
export type SectionId = z.infer<typeof SectionId>;

export const IsoTime = z.string().datetime({ offset: true });

export const SystemState = z.object({
  id: SystemId,
  name: z.string().min(1),
  record_for: z.string().min(1),
  status: SourceStatus,
  /** Last successful pull. Null when never synced (or not connected). */
  synced_at: IsoTime.nullable(),
});
export type SystemState = z.infer<typeof SystemState>;

export const QueueItem = z.object({
  id: z.string().min(1),
  section: SectionId,
  when: z.enum(['today', 'this_week']),
  trigger: z.string().min(1),
  subject: z.object({ kind: z.enum(['student', 'group']), label: z.string().min(1), ref: z.string().min(1).nullable() }),
  why: z.string().min(1),
  systems_checked: z.array(SystemId).min(1),
  next_step: z.string().min(1),
  /** The approval the next step needs, or 'read_only' when it changes nothing. */
  approval: z.enum(['read_only', 'needs_approval', 'bulk_needs_approval']),
  /** The oldest pull among the systems checked, so the item is never fresher than its stalest source. */
  pulled_at: IsoTime.nullable(),
  /** Systems behind this item that are down: the item is shown as possibly out of date. */
  down_systems: z.array(SystemId),
});
export type QueueItem = z.infer<typeof QueueItem>;

export const EnrollmentTarget = z.object({
  target: z.number().int().positive(),
  confirmed_paid: z.number().int().nonnegative(),
  days_left: z.number().int().positive(),
  assumed_rate: z.number().gt(0).lte(1),
  remaining: z.number().int().nonnegative(),
  daily_required: z.number().int().nonnegative(),
  prospects_needed: z.number().int().nonnegative(),
  source: SystemId,
  pulled_at: IsoTime.nullable(),
  /** AO5.2: the period and who set the target (null on the sample). */
  period_label: z.string().nullable(),
  ends_on: z.string().nullable(),
  set_by: z.string().nullable(),
  set_at: IsoTime.nullable(),
});
export type EnrollmentTarget = z.infer<typeof EnrollmentTarget>;

/** AO5.2: four separate counts for the target period, never derived from one another. */
export const Funnel = z.object({
  registrations: z.number().int().nonnegative(),
  confirmed_paid: z.number().int().nonnegative(),
  activated: z.number().int().nonnegative(),
  engaged: z.number().int().nonnegative(),
  source: SystemId,
  pulled_at: IsoTime,
});
export type Funnel = z.infer<typeof Funnel>;

/** AO5.2: a trigger that did not check anything today, and why (suppressed, needs a system, or not run yet). */
export const TriggerCheck = z.object({ trigger: z.string(), label: z.string(), outcome: z.enum(['suppressed', 'needs_system', 'not_run']), detail: z.string() });
export type TriggerCheck = z.infer<typeof TriggerCheck>;

export const TodayPayload = z.object({
  /** True while Today runs on the invented sample (Release 1). The screen labels it on every view. */
  sample: z.boolean(),
  generated_at: IsoTime,
  briefing: z.object({ headline: z.string().min(1), start_with: z.string().nullable(), detail: z.string().min(1) }),
  /** Null when leadership has not set a target that covers today (live only). */
  target: EnrollmentTarget.nullable(),
  /** AO5.2: registrations, confirmed paid, activated and engaged in the target period (null on the sample or with no target). */
  funnel: Funnel.nullable(),
  /** AO5.2: triggers that did not check anything today. Empty on the sample. */
  checks: z.array(TriggerCheck),
  /** AO5.2: when the alert job last ran today (null when it has not run today, or on the sample). */
  alerts_checked_at: IsoTime.nullable(),
  sections: z.array(z.object({ id: SectionId, label: z.string().min(1), count: z.number().int().nonnegative(), systems: z.array(SystemId) })),
  queue: z.array(QueueItem),
  may_do: z.array(z.object({ level: z.number().int().min(1).max(5), name: z.string().min(1), rule: z.string().min(1) })).length(5),
  systems: z.array(SystemState).length(8),
  /** AO3.4: 'live' when the systems card reads admissions_ops_source_sync_state, 'sample' when it is invented too. */
  systems_source: z.enum(['sample', 'live']),
});
export type TodayPayload = z.infer<typeof TodayPayload>;
