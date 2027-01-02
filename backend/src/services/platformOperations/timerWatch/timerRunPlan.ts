/**
 * The task 1 run plan: every timer in the source, and the one read_timer_registry_entry lookup each needs.
 *
 * Pure. The unit is the timer, not the call site: two of the page's call sites (the scheduler's own
 * cron.schedule lines) start every timer in its two registries, so those two lines are replaced here by
 * the registry entries they start. Every other call site is one timer. Unnamed sites get no lookup.
 */
import type { TimerSite } from '../timerScanTypes';
import type { PlannedTimer, SchedulerRegistryEntry, TimerRunPlan, TimerSource } from './timerWatchTypes';

const SCHEDULER = 'backend/src/services/aiOpsScheduler.ts';
const STARTERS = 2;

export class TimerPlanError extends Error {
  readonly errorClass = 'ContractViolation';
}

function fromRegistry(e: SchedulerRegistryEntry): PlannedTimer {
  // No known wrapper, or a row the source does not name: nothing to look up, and the answer is cannot tell.
  const known = e.how !== 'unknown' && e.row !== null;
  return {
    timer: e.agentName, ref: `${SCHEDULER} ${e.registry} "${e.label}"`, source: 'registry',
    schedule: e.schedule, how: known ? e.how : 'unknown', look_up: known ? e.row : null,
  };
}

function fromSite(s: TimerSite): PlannedTimer {
  const ref = `${s.file}:${s.line}`;
  return s.reportsAs === null
    ? { timer: ref, ref, source: 'unnamed_site', schedule: s.schedule, how: 'none', look_up: null }
    : { timer: s.reportsAs, ref, source: 'named_site', schedule: s.schedule, how: 'cron_instrumentation', look_up: s.reportsAs };
}

export function buildTimerRunPlan(sites: readonly TimerSite[], registry: readonly SchedulerRegistryEntry[]): TimerRunPlan {
  const starters = sites.filter((s) => s.file === SCHEDULER && s.schedule === null);
  if (starters.length !== STARTERS) {
    throw new TimerPlanError(`expected the scheduler's ${STARTERS} registry starter lines in the timer scan, found ${starters.length}`);
  }
  const timers = [...registry.map(fromRegistry), ...sites.filter((s) => !starters.includes(s)).map(fromSite)];
  if (new Set(timers.map((t) => t.ref)).size !== timers.length) throw new TimerPlanError('two timers share one source reference');
  const look_ups = [...new Set(timers.flatMap((t) => (t.look_up ? [t.look_up] : [])))].sort();
  const n = (source: TimerSource) => timers.filter((t) => t.source === source).length;
  return {
    timers, look_ups, page_sites: sites.length, starter_sites: starters.length,
    counts: { timers: timers.length, look_ups: look_ups.length, registry: n('registry'), named_site: n('named_site'), unnamed_site: n('unnamed_site') },
  };
}
