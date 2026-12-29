/**
 * One timer in, one answer out: watched, not watched with the reason, or cannot tell.
 *
 * Pure. "Watched" means the 15-minute cron health check (services/cronHealthAlertService.ts) covers the
 * runs of this timer. The platform behaviour it rests on, pinned by __tests__/timerWatched.test.ts:
 *
 * - The check reads only ai_agents rows with trigger_type 'cron' and enabled true.
 * - It judges lateness by that row's own schedule and a recorded last run, not by the override the timer
 *   really runs on; and errors only from 5 or more activity rows.
 * - An override (cron_schedule_configs) replaces the code default; one that is off stops the timer.
 * - What a run leaves behind depends on its wrapper: trackAgentRun writes no activity rows; a workforce
 *   director's gate records no failure and no last run, so the check can never alert on it.
 *
 * It says nothing about whether a timer actually ran. That is a separate, later task.
 */
import type { ReadTimerRegistryEntryOutput, TimerRecord } from '../../agentDomain/scaffold/read_timer_registry_entry/read_timer_registry_entry.handler';
import type { PlannedTimer, ScheduleView, TimerAnswer, Verdict } from './timerWatchTypes';

/** One tool run's answer for one row name. */
export interface TimerRead { run_id: string | null; read_at: string; output: ReadTimerRegistryEntryOutput }

const SCRIPTS_DIR = 'backend/src/scripts/';

function scheduleView(codeDefault: string | null, rec: TimerRecord | null): ScheduleView {
  const hasRow = !!rec?.read_rows.ai_agents_id;
  const override = rec && rec.override_schedule !== 'none' ? rec.override_schedule : null;
  const registry = rec?.registry_schedule ?? null;
  const off = rec?.override_enabled === false;
  const runs_on = off ? null : override ?? codeDefault;
  const reg = !hasRow ? 'no registry row' : registry === null ? 'the registry row has no schedule' : registry === runs_on ? 'registry says the same' : `registry says ${registry}`;
  const parts: string[] = [];
  if (off) parts.push('switched off by its override, so it does not run');
  else if (override) parts.push(`runs ${override} per override; ${reg}`);
  else if (codeDefault) parts.push(`runs ${codeDefault} per its code default; ${rec ? `no override; ${reg}` : 'no registry row was read'}`);
  else parts.push('no schedule in the code or an override');
  if (hasRow && registry && runs_on && registry !== runs_on) parts.push(`the check judges lateness by the registry's ${registry}, not ${runs_on}`);
  return { runs_on, code_default: codeDefault, registry, override, says: parts.join('; ') };
}

/** Signs that a call site is not a schedule at all. The verdict never changes; the caution is stated beside it. */
export function notAScheduleCautions(t: Pick<PlannedTimer, 'ref' | 'schedule'>): string[] {
  const out: string[] = [];
  if (t.ref.startsWith(SCRIPTS_DIR)) out.push(`this site is in a script a person runs by hand (${SCRIPTS_DIR}), so it repeats only while that script runs; it is likely not a scheduled job`);
  const ms = /^(\d+) ms$/.exec(t.schedule ?? '');
  if (ms && Number(ms[1]) < 1000) out.push(`it repeats every ${ms[1]} ms, faster than any scheduled job runs; it is likely a test or load loop, not a schedule`);
  return out;
}

export function answerTimer(t: PlannedTimer, all: readonly PlannedTimer[], read: TimerRead | null): TimerAnswer {
  const out = read?.output ?? null;
  const rec = out && 'status' in out && out.status === 'ok' ? out : null;
  const cautions = notAScheduleCautions(t);
  const answer = (verdict: Verdict, reason: string, says: string, limits: string[] = []): TimerAnswer => ({
    timer: t.timer, ref: t.ref, source: t.source, verdict, reason, says, row: t.look_up,
    schedule: scheduleView(t.schedule, rec), limits: [...cautions, ...limits],
    run_id: read?.run_id ?? null, read_at: read?.read_at ?? null,
  });

  if (t.how === 'none') return answer('not_watched', 'no_row_records_its_runs', 'not watched: no registry row records its runs, so the check never sees it');
  // How a run is recorded decides everything below; when that is not known, no registry read can settle it.
  if (t.how === 'unknown' || t.look_up === null) return answer('cannot_tell', 'wrapper_unknown', "cannot tell: how this timer's wrapper records a run is not known");
  const row = t.look_up;
  if (!out) return answer('cannot_tell', 'registry_not_read', `cannot tell: the registry was not read for row ${row}`);
  if ('error' in out) return answer('cannot_tell', 'registry_not_read', `cannot tell: the registry could not be read for row ${row} (${out.message})`);
  if (out.status === 'ambiguous') return answer('cannot_tell', 'registry_ambiguous', `cannot tell: ${out.note}`);

  const limits: string[] = [];
  const sharing = all.filter((x) => x.look_up === row);
  if (sharing.length > 1) limits.push(`${sharing.length} timers share row ${row}, so their runs pool on one row`);
  if (out.status === 'not_found' || !out.read_rows.ai_agents_id) {
    if (rec?.override_enabled === false) limits.push('the override switches this timer off, so it does not run at all');
    return answer('not_watched', 'no_registry_row', `not watched: there is no ai_agents row ${row}`, limits);
  }
  if (out.agent_name !== row) return answer('cannot_tell', 'registry_read_wrong_row', `cannot tell: this timer's runs land on row ${row}, but the registry read was for ${out.agent_name}`);
  if (out.override_enabled === false) limits.push('the override switches this timer off, so it does not run at all');
  if (out.trigger_type === null) return answer('cannot_tell', 'row_trigger_unknown', `cannot tell: row ${row} records no trigger type`, limits);
  if (out.trigger_type !== 'cron') return answer('not_watched', 'not_a_cron_row', `not watched: row ${row} is ${out.trigger_type}, not cron, so the check skips it`, limits);
  if (!out.enabled) return answer('not_watched', 'row_disabled', `not watched: row ${row} is disabled, so the check skips it`, limits);
  if (t.how === 'director_gate') {
    return answer('not_watched', 'check_can_never_alert', `not watched: the check reads row ${row}, but this timer's wrapper records successes and skips only, never a failure, and never sets the last run time, so the check can never raise an alert for it`, limits);
  }
  const countersOnly = t.how === 'trackAgentRun';
  if (!out.registry_schedule) {
    if (countersOnly) return answer('not_watched', 'check_can_judge_nothing', `not watched: row ${row} has no schedule and this timer's wrapper writes no activity rows, so there is nothing the check can judge`, limits);
    limits.push('the row has no schedule, so the check can judge errors but never lateness');
  } else {
    limits.push('lateness is judged only from a recorded last run: a timer that has never run cannot be caught late until it runs once');
  }
  if (countersOnly) {
    limits.push('its wrapper writes no activity rows, so the check can judge lateness but not errors');
    return answer('watched', 'watched_lateness_only', `watched, for lateness only, through row ${row}`, limits);
  }
  return answer('watched', 'watched', `watched through row ${row}`, limits);
}
