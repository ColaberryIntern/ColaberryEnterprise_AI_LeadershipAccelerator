/**
 * read_timer_run_history: did this one timer actually run when it should have? (CC-20261221-wbaz)
 *
 * WHAT IT IS FOR
 * Ellis task 2, agreed with Kes on 8 Dec as the second of three single tasks; plan approved by Ali on
 * 2026-12-21. Task 1 (read_timer_registry_entry) answers "is this timer watched?" from the schedule
 * rows; this answers "did it run?" from the run records. The verdict rule and why both run records
 * count live in livenessRule.ts and judgeRunHistory.ts.
 *
 * IT READS (inside a READ ONLY transaction with a 5 s statement timeout, readOnlyReads.ts)
 *   ai_agents               the registry row(s) for the timer's names (schedule, enabled, status, last run, counts)
 *   cron_schedule_configs   the override row for the timer's names, if any (same name map as task 1)
 *   ai_agent_activity_logs  that registry row's newest 50 rows from the last 30 days (id, action, result, time)
 *
 * IT DOES NOT WRITE. The transaction is READ ONLY, so Postgres refuses a write if one is ever added.
 *
 * THE BAR IT WILL BE CHECKED AGAINST
 * 10 timers in a key held by Kes and Ali, including AICOOStrategicCycle (the timer an activity-log-only
 * check gets wrong), one switched-off timer and one with a short-name override: 10 of 10 verdicts match
 * a hand check of the same rows, with 0 writes.
 *
 * FAILURE MODES
 * - Bad timer name: `invalid_input`, nothing read (task 1's resolveTimer, so both tools accept the same names).
 * - Neither table has the name: `not_found`. Two registry rows share it: `ambiguous`, never one picked.
 * - Database unreachable, a statement over 5 s, or any query error: an error payload the model can read,
 *   logged with its error class. Never throws to the caller. No retry: the caller can ask again.
 * - Not handled here: whether the caller may run it. That is the grant and domainToolRunService.
 */
import { Op, type Transaction } from 'sequelize';
import AiAgent from '../../../../models/AiAgent';
import AiAgentActivityLog from '../../../../models/AiAgentActivityLog';
import CronScheduleConfig from '../../../../models/CronScheduleConfig';
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import { namesForTimer, registryNameFor } from '../../../platformOperations/cronOverrideNames';
import { inReadOnlyTransaction } from '../../readOnlyReads';
import { resolveTimer, type OverrideRow } from '../read_timer_registry_entry/read_timer_registry_entry.handler';
import {
  ACTIVITY_ROW_CAP, ACTIVITY_WINDOW_DAYS, judgeRunHistory, type ActivityRow, type RegistryRunRow,
} from './judgeRunHistory';
import { TOOL_NAME } from './read_timer_run_history.schema';

export const AGENT_NAME = 'PlatformDomainAgent';

export interface ReadTimerRunHistoryArgs { timer?: unknown }

const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : new Date(v as string | Date));

async function readRegistryAndOverride(timer: string, t: Transaction): Promise<{ registry: RegistryRunRow[]; override: OverrideRow | null }> {
  const names = namesForTimer(timer);
  const [registry, overrides] = await Promise.all([
    AiAgent.findAll({
      where: { agent_name: { [Op.in]: names } },
      attributes: ['id', 'agent_name', 'schedule', 'enabled', 'status', 'trigger_type', 'last_run_at', 'run_count', 'error_count', 'created_at'],
      order: [['id', 'ASC']], limit: 5, raw: true, transaction: t,
    }),
    CronScheduleConfig.findAll({
      where: { agent_name: { [Op.in]: names } },
      attributes: ['id', 'agent_name', 'active_schedule', 'enabled'],
      order: [['agent_name', 'ASC']], limit: 5, raw: true, transaction: t,
    }),
  ]);
  // Same precedence as task 1 and the Operations page: a row under the registry name wins.
  const ovr = overrides as unknown as OverrideRow[];
  const regName = registryNameFor(timer);
  const override = ovr.find((o) => o.agent_name === regName) ?? ovr[0] ?? null;
  const rows = (registry as unknown as Array<Record<string, unknown>>).map((r): RegistryRunRow => ({
    id: String(r.id), agent_name: String(r.agent_name), schedule: (r.schedule as string | null) ?? null, enabled: Boolean(r.enabled),
    status: (r.status as string | null) ?? null, trigger_type: (r.trigger_type as string | null) ?? null,
    last_run_at: toDate(r.last_run_at), run_count: r.run_count === null || r.run_count === undefined ? null : Number(r.run_count),
    error_count: r.error_count === null || r.error_count === undefined ? null : Number(r.error_count), created_at: toDate(r.created_at),
  }));
  return { registry: rows, override };
}

/** Bounded by time and count: the agent_id index finds the rows, the window keeps the sort small. */
async function readActivity(agentId: string, now: Date, t: Transaction): Promise<ActivityRow[]> {
  const since = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * 86_400_000);
  const rows = await AiAgentActivityLog.findAll({
    where: { agent_id: agentId, created_at: { [Op.gte]: since } },
    attributes: ['id', 'action', 'result', 'created_at'],
    order: [['created_at', 'DESC']], limit: ACTIVITY_ROW_CAP, raw: true, transaction: t,
  });
  return (rows as unknown as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id), action: (r.action as string | null) ?? null, result: (r.result as string | null) ?? null, created_at: new Date(r.created_at as string),
  }));
}

async function run(args: ReadTimerRunHistoryArgs, now: () => Date): Promise<string> {
  const resolved = resolveTimer(args?.timer);
  if ('error' in resolved) return JSON.stringify({ error: 'invalid_input', message: resolved.error });
  const { timer } = resolved;
  const at = now();
  try {
    const { registry, override, activity } = await inReadOnlyTransaction(async (t) => {
      const ro = await readRegistryAndOverride(timer, t);
      // Activity is read only for a single registry row: an ambiguous or missing row has no one id to read by.
      const act = ro.registry.length === 1 ? await readActivity(ro.registry[0].id, at, t) : [];
      return { ...ro, activity: act };
    });
    return JSON.stringify(judgeRunHistory(timer, registry, override, activity, at));
  } catch (e: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'domain_tool_failed', outcome: 'failure',
      error_class: e instanceof Error ? e.constructor.name : 'UnknownError', context: { agent: AGENT_NAME, tool: TOOL_NAME },
    }));
    return JSON.stringify({ error: 'Tool execution failed', message: 'The timer\'s run records could not be read right now.' });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function readTimerRunHistory(args: ReadTimerRunHistoryArgs = {}, now: () => Date = () => new Date()): Promise<string> {
  return withToolRecording({ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }, () => run(args, now));
}
