/**
 * Shapes for Ellis task 1, "is this timer watched by the 15-minute failure check?"
 * (platform.CAP.scheduler_liveness_watch.L4-AGENT-WATCHED).
 *
 * The rules in this folder are Quincy Ninying's, ported from
 * github.com/qninying/platform-reliability-agent (src/capabilities/timerWatched.ts, task1RunPlan.ts and
 * src/inventory/registrySource.ts) so that Ellis can answer on the platform, in one batch, instead of a
 * person running the tool once per timer.
 */

/**
 * How a timer's runs are recorded, which decides what the check can ever see. `cron_instrumentation` is the
 * wrapper in services/cronInstrumentation.ts; its function is not named here because the registry guard
 * (cronRegistryReconciliation.test.ts) counts every mention of it.
 */
export type Recording = 'cron_instrumentation' | 'trackAgentRun' | 'runAgent' | 'own_row' | 'director_gate' | 'unknown';

/** One entry of the scheduler's two registries, read from source at build time. */
export interface SchedulerRegistryEntry {
  readonly registry: 'SCHEDULE_REGISTRY' | 'DYNAMIC_SCHEDULE_REGISTRY';
  readonly agentName: string;
  readonly label: string;
  /** The code default the timer is registered with. */
  readonly schedule: string;
  readonly how: Recording;
  /** The ai_agents row its runs land on; null when the source does not say. */
  readonly row: string | null;
}

export type TimerSource = 'registry' | 'named_site' | 'unnamed_site';

/** One timer in the plan, and the one tool lookup it needs (null when it needs none). */
export interface PlannedTimer {
  readonly timer: string;
  /** Where it is in the source. Unique per timer; the name is not (Dara has three timers). */
  readonly ref: string;
  readonly source: TimerSource;
  readonly schedule: string | null;
  readonly how: Recording | 'none';
  readonly look_up: string | null;
}

export interface TimerRunPlan {
  readonly timers: readonly PlannedTimer[];
  /** Distinct row names to read, sorted. Timers that share a row share the read. */
  readonly look_ups: readonly string[];
  /** Call sites as the Operations page counts them. */
  readonly page_sites: number;
  /** The scheduler's own two cron.schedule lines, which start every registry timer. */
  readonly starter_sites: number;
  readonly counts: Readonly<Record<TimerSource, number> & { timers: number; look_ups: number }>;
}

export type Verdict = 'watched' | 'not_watched' | 'cannot_tell';

export interface ScheduleView {
  /** What the timer actually runs on: the override where one exists, else the code default. */
  runs_on: string | null;
  code_default: string | null;
  registry: string | null;
  override: string | null;
  says: string;
}

export interface TimerAnswer {
  timer: string;
  ref: string;
  source: TimerSource;
  verdict: Verdict;
  reason: string;
  says: string;
  row: string | null;
  schedule: ScheduleView;
  limits: string[];
  /** The tool run this answer was read from; null for a timer that needed no lookup. */
  run_id: string | null;
  read_at: string | null;
}
