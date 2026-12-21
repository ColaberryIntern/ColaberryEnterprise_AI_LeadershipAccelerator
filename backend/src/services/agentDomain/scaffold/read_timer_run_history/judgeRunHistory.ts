/**
 * Ellis task 2's verdict from the rows read (CC-20261221-wbaz). Pure: no database, no clock.
 *
 * TWO RECORDS OF A RUN, AND WHY BOTH COUNT
 *   ai_agents.last_run_at        written after every run by runAgent() and trackAgentRun()
 *   ai_agent_activity_logs rows  written by agents that log what they did
 * Measured 2026-12-18: AICOOStrategicCycle runs every 30 minutes and its last_run_at was current,
 * but it had ZERO activity rows in 7 days, because trackAgentRun() timers write none. A verdict from
 * the activity log alone would call it silent while it runs. So a run either record shows is a run;
 * the answer names which record the verdict rests on and what each one says on its own.
 *
 * ORDER OF ANSWERS (first that applies wins)
 *   no registry row              cannot_tell  (activity rows hang off the registry id: nothing to measure)
 *   disabled or paused           not_expected (agentControlDecision, the scheduler's own gate)
 *   override switched off        not_expected (the scheduler does not run it)
 *   no schedule at all           not_expected (event-driven or on-demand: not a timer)
 *   schedule unreadable          cannot_tell
 *   no run on record, new row    cannot_tell  (registered less than one late-threshold ago)
 *   otherwise                    on_time / late / silent by livenessRule.classify
 */
import { agentControlDecision } from '../../../agents/agentControlGate';
import type { OverrideRow } from '../read_timer_registry_entry/read_timer_registry_entry.handler';
import { RULE_TEXT, classify, humanDuration, thresholdsFor, type Thresholds, type Timeliness } from './livenessRule';

export interface RegistryRunRow {
  id: string; agent_name: string; schedule: string | null; enabled: boolean; status: string | null; trigger_type: string | null;
  last_run_at: Date | null; run_count: number | null; error_count: number | null; created_at: Date | null;
}
export interface ActivityRow { id: string; action: string | null; result: string | null; created_at: Date }

export type RunVerdict = Timeliness | 'not_expected' | 'cannot_tell';
type EvidenceSource = 'ai_agents.last_run_at' | 'ai_agent_activity_logs';

/** How far back the activity log is read. Production keeps about 30 days (oldest row 2026-11-19 on 12-18). */
export const ACTIVITY_WINDOW_DAYS = 30;
/** Most activity rows read per call; only the newest matter for a verdict. */
export const ACTIVITY_ROW_CAP = 50;
const RECENT_SHOWN = 10;

export interface RunHistoryRecord {
  status: 'ok';
  checked_at: string;
  timer_name: string;
  agent_name: string | null;
  verdict: RunVerdict;
  verdict_reason: string;
  schedule_judged: {
    schedule: string | null; from: 'override' | 'registry' | null;
    registry_schedule: string | null; override_schedule: string | null; override_enabled: boolean | null; override_filed_as: string | null;
  };
  /** The rule in words. On every answer, as approved. */
  rule: string;
  /** The numbers the rule produced for this schedule; null only when there is no usable schedule. */
  thresholds: Thresholds | null;
  evidence: {
    latest_run_at: string | null; latest_from: EvidenceSource | null; elapsed_ms: number | null;
    registry: { last_run_at: string | null; run_count: number | null; error_count: number | null; on_its_own: Timeliness | null };
    activity_log: {
      window_days: number; rows_read: number; latest_at: string | null; latest_result: string | null; latest_action: string | null;
      failed_in_rows_read: number; on_its_own: Timeliness | null;
    };
    /** null when only one record (or neither) has a run to judge. */
    records_agree: boolean | null;
  };
  recent_activity: Array<{ id: string; at: string; result: string | null; action: string | null }>;
  read_rows: { ai_agents_id: string | null; cron_schedule_configs_id: string | null; activity_log_ids: string[] };
  note: string | null;
  judgment: string;
}

export type ReadTimerRunHistoryOutput =
  | RunHistoryRecord
  | { status: 'not_found'; checked_at: string; timer_name: string; rule: string; note: string }
  | { status: 'ambiguous'; checked_at: string; timer_name: string; ai_agents_ids: string[]; rule: string; note: string }
  | { error: string; message: string };

const JUDGMENT = 'The verdict is the approved rule applied to the rows as stored. Whether a late or silent timer matters, '
  + 'and whether anyone should be told, is a person\'s call.';

const usable = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);
const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

/** Pure. The schedule the scheduler actually uses: an override that is on and has a schedule wins. */
export function scheduleToJudge(reg: RegistryRunRow | null, override: OverrideRow | null): { schedule: string | null; from: 'override' | 'registry' | null } {
  const o = override && override.enabled ? usable(override.active_schedule) : null;
  if (o) return { schedule: o, from: 'override' };
  const r = reg ? usable(reg.schedule) : null;
  return r ? { schedule: r, from: 'registry' } : { schedule: null, from: null };
}

export function judgeRunHistory(
  timer: string, registry: RegistryRunRow[], override: OverrideRow | null, activity: ActivityRow[], now: Date,
): ReadTimerRunHistoryOutput {
  const checkedAt = now.toISOString();
  if (registry.length > 1) {
    return { status: 'ambiguous', checked_at: checkedAt, timer_name: timer, ai_agents_ids: registry.map((r) => r.id), rule: RULE_TEXT,
      note: `${registry.length} registry rows share the name ${timer}, so there is no single run record to judge. Each id is listed.` };
  }
  const reg = registry[0] ?? null;
  if (!reg && !override) {
    return { status: 'not_found', checked_at: checkedAt, timer_name: timer, rule: RULE_TEXT,
      note: `No registry row and no override row is named ${timer}. Names are matched exactly, including case, or through the name map.` };
  }

  const judged = scheduleToJudge(reg, override);
  const t = judged.schedule ? thresholdsFor(judged.schedule, now) : null;
  const thresholds = t && !('error' in t) ? t : null;
  const rows = [...activity].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  const latestAct = rows[0] ?? null;
  const regLast = reg?.last_run_at ?? null;
  const since = (d: Date | null) => (d ? Math.max(0, now.getTime() - d.getTime()) : null);
  const own = (d: Date | null): Timeliness | null => (thresholds && d ? classify(since(d) as number, thresholds) : null);

  const candidates: Array<{ at: Date; from: EvidenceSource }> = [];
  if (regLast) candidates.push({ at: regLast, from: 'ai_agents.last_run_at' });
  if (latestAct) candidates.push({ at: latestAct.created_at, from: 'ai_agent_activity_logs' });
  const latest = candidates.sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;

  const notes: string[] = [];
  const filedAs = reg && override && override.agent_name !== reg.agent_name ? override.agent_name : null;
  if (filedAs) notes.push(`The override is filed under the scheduler's name ${filedAs}; it is paired with this registry row by the name map.`);
  if (reg && rows.length === 0) {
    notes.push(`No activity-log rows in ${ACTIVITY_WINDOW_DAYS} days. Some timers (those wrapped by trackAgentRun, e.g. AICOOStrategicCycle) `
      + 'record runs only on the registry row, so an empty activity log is not by itself a missed run.');
  }
  if (latest && latest.at.getTime() > now.getTime()) notes.push('The latest run is stamped after the time of this check (clock skew); it is counted as just now.');
  if (t && 'error' in t) notes.push(t.error);

  const regOwn = own(regLast);
  const actOwn = own(latestAct?.created_at ?? null);
  const agree = regOwn && actOwn ? regOwn === actOwn : null;
  if (agree === false) notes.push(`The two records disagree on their own: the registry row says ${regOwn}, the activity log says ${actOwn}. The verdict uses the more recent run.`);

  const { verdict, reason } = decide();
  return {
    status: 'ok',
    checked_at: checkedAt,
    timer_name: timer,
    agent_name: reg ? reg.agent_name : null,
    verdict,
    verdict_reason: reason,
    schedule_judged: {
      schedule: judged.schedule, from: judged.from,
      registry_schedule: reg ? usable(reg.schedule) : null,
      override_schedule: override ? usable(override.active_schedule) : null,
      override_enabled: override ? Boolean(override.enabled) : null,
      override_filed_as: filedAs,
    },
    rule: RULE_TEXT,
    thresholds,
    evidence: {
      latest_run_at: iso(latest?.at), latest_from: latest?.from ?? null, elapsed_ms: since(latest?.at ?? null),
      registry: { last_run_at: iso(regLast), run_count: reg?.run_count ?? null, error_count: reg?.error_count ?? null, on_its_own: regOwn },
      activity_log: {
        window_days: ACTIVITY_WINDOW_DAYS, rows_read: rows.length, latest_at: iso(latestAct?.created_at), latest_result: latestAct?.result ?? null,
        latest_action: latestAct?.action ?? null, failed_in_rows_read: rows.filter((r) => r.result === 'failed').length, on_its_own: actOwn,
      },
      records_agree: agree,
    },
    recent_activity: rows.slice(0, RECENT_SHOWN).map((r) => ({ id: r.id, at: r.created_at.toISOString(), result: r.result, action: r.action })),
    read_rows: { ai_agents_id: reg ? reg.id : null, cron_schedule_configs_id: override ? override.id : null, activity_log_ids: rows.map((r) => r.id) },
    note: notes.length ? notes.join(' ') : null,
    judgment: JUDGMENT,
  };

  function decide(): { verdict: RunVerdict; reason: string } {
    if (!reg) return { verdict: 'cannot_tell', reason: `There is an override row named ${override!.agent_name} but no registry row, and run records hang off the registry row, so there is nothing to measure. The missing row is the finding.` };
    const control = agentControlDecision(reg);
    if (!control.run) return { verdict: 'not_expected', reason: `The timer is ${control.reason} on its registry row, so the scheduler skips it and silence is expected.` };
    if (override && !override.enabled) return { verdict: 'not_expected', reason: 'The schedule override is switched off, so the scheduler does not run this timer and silence is expected.' };
    if (!judged.schedule) return { verdict: 'not_expected', reason: `There is no schedule on the registry row${reg.trigger_type ? ` (trigger_type ${reg.trigger_type})` : ''} or an override, so it is not a timer and has no time it should have run.` };
    if (!thresholds) return { verdict: 'cannot_tell', reason: `The schedule ${judged.schedule} could not be turned into fire times, so there is nothing to judge against.` };
    if (!latest) {
      const age = since(reg.created_at);
      if (age === null || age <= thresholds.late_after_ms) {
        return { verdict: 'cannot_tell', reason: `No run on record from either source, and the timer was registered ${age === null ? 'at an unknown time' : `${humanDuration(age)} ago`}, less than one late threshold (${humanDuration(thresholds.late_after_ms)}), so it has not had a full interval yet.` };
      }
      return { verdict: classify(age, thresholds), reason: `No run on record from either source since the timer was registered ${humanDuration(age)} ago; a run was due every ${humanDuration(thresholds.interval_ms)}.` };
    }
    const elapsed = since(latest.at) as number;
    const v = classify(elapsed, thresholds);
    const limits = `late after ${humanDuration(thresholds.late_after_ms)}, silent after ${humanDuration(thresholds.silent_after_ms)}`;
    return { verdict: v, reason: `Last run ${humanDuration(elapsed)} ago (from ${latest.from}), on a schedule of ${judged.schedule} (${judged.from}): every ${humanDuration(thresholds.interval_ms)}, ${limits}.` };
  }
}
