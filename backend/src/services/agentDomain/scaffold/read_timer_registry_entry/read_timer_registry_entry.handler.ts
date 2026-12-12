/**
 * read_timer_registry_entry: one timer's registry entry and schedule override (CC-20261210-b9e0).
 *
 * WHAT IT IS FOR
 * Ellis task 1, "is this timer watched?" (agreed with Kes on 8 Dec). Ellis judges each timer
 * against its production override where one exists and names both when they differ
 * (WeeklyStrategicBriefing: 07:45 override, 06:45 registry). This tool does the mechanical part,
 * which Quincy did by hand from the Operations page: read the two rows and put them side by side.
 *
 * IT READS
 *   ai_agents              the registry row whose agent_name is the timer (schedule, enabled, trigger_type)
 *   cron_schedule_configs  the override row with the same agent_name, if any (active_schedule, enabled)
 *
 * IT DOES NOT WRITE. Keep it that way: a read tool that starts writing is a different grant.
 *
 * NAMES: exact, plus the name map. 19 of the 37 override rows are filed under the scheduler's
 * shorter name (override `AdmissionsAssistant`, registry `AdmissionsAssistantAgent`, measured
 * 2026-12-10). platformOperations/cronOverrideNames.ts pairs them from evidence (run times), and
 * both this tool and the Operations page use it, so their answers still agree. Either name finds
 * the timer; `override_filed_as` says when the override sits under the other name. Nothing is
 * guessed from spelling at run time: a name not in the map is matched exactly.
 *
 * THE BAR IT WAS APPROVED AGAINST
 * "On 10 hand-checked timers (including WeeklyStrategicBriefing and Dara's three), 10 of 10 returned
 * records match the hand-checked registry and override values, with 0 writes."
 *
 * FAILURE MODES
 * - Bad timer name (missing, not a string, too long, characters no agent_name has): an
 *   `invalid_input` payload, and nothing is read.
 * - Neither table has the name: `not_found`, plus up to 5 names that match ignoring case.
 * - Two registry rows share the name (nothing prevents it; see aiOpsScheduler's activeTasks note):
 *   `ambiguous` with both ids, never one picked silently.
 * - Override row exists but is switched off: returned as it is, with `override_enabled: false` and a
 *   note. The scheduler does NOT run a timer whose override is off, and the Operations page ignores
 *   a switched-off override's schedule; the note says both.
 * - Database unreachable or a query throws: an error payload the model can read, logged with its
 *   error class. Never throws to the caller. No retry: one read per call; the caller can ask again.
 * - Not handled here: whether the caller may run it. That is the grant (tools_granted) and
 *   domainToolRunService's checks, exactly as for the other domain agent tools.
 */
import { Op } from 'sequelize';
import AiAgent from '../../../../models/AiAgent';
import CronScheduleConfig from '../../../../models/CronScheduleConfig';
import { withToolRecording } from '../../../agents/tools/toolInvocationRecorder';
import { namesForTimer, registryNameFor } from '../../../platformOperations/cronOverrideNames';
import { MAX_TIMER_NAME, TIMER_NAME_PATTERN, TOOL_NAME } from './read_timer_registry_entry.schema';

export const AGENT_NAME = 'PlatformDomainAgent';
const SUGGESTIONS_CAP = 5;

export interface RegistryRow { id: string; agent_name: string; schedule: string | null; enabled: boolean; trigger_type: string | null }
export interface OverrideRow { id: string; agent_name: string; active_schedule: string | null; enabled: boolean }

export interface ReadTimerRegistryEntryArgs { timer?: unknown }

export interface TimerRecord {
  status: 'ok';
  checked_at: string;
  /** The name that was asked for. */
  timer_name: string;
  /** The registry row's agent_name, or null when only an override row exists under this name. */
  agent_name: string | null;
  /** ai_agents.schedule; null when there is no registry row or its schedule is blank. */
  registry_schedule: string | null;
  /** ai_agents.enabled; null when there is no registry row. */
  enabled: boolean | null;
  /** ai_agents.trigger_type (cron, on_demand, event_driven); null when there is no registry row. */
  trigger_type: string | null;
  /** cron_schedule_configs.active_schedule, or "none" when there is no override row. */
  override_schedule: string;
  /** cron_schedule_configs.enabled; null when there is no override row. */
  override_enabled: boolean | null;
  /** The override row's name when it differs from the registry name (the scheduler's name); null otherwise. */
  override_filed_as: string | null;
  /** True only when both schedules exist and are different strings. */
  schedules_differ: boolean;
  read_rows: { ai_agents_id: string | null; cron_schedule_configs_id: string | null };
  note: string | null;
  judgment: string;
}

export type ReadTimerRegistryEntryOutput =
  | TimerRecord
  | { status: 'not_found'; checked_at: string; timer_name: string; did_you_mean: string[]; note: string }
  | { status: 'ambiguous'; checked_at: string; timer_name: string; ai_agents_ids: string[]; note: string }
  | { error: string; message: string };

const JUDGMENT = 'These are the two rows as stored. Whether the timer is watched, which schedule matters, and '
  + 'whether anyone should be told is a person\'s call.';

/** Pure. The timer name to look up, or why it cannot be used. Nothing is read for a bad name. */
export function resolveTimer(raw: unknown): { timer: string } | { error: string } {
  if (typeof raw !== 'string') return { error: 'timer is required: one timer name, e.g. WeeklyStrategicBriefing.' };
  const timer = raw.trim();
  if (!timer) return { error: 'timer is required: one timer name, e.g. WeeklyStrategicBriefing.' };
  if (timer.length > MAX_TIMER_NAME) return { error: `timer is at most ${MAX_TIMER_NAME} characters.` };
  if (!TIMER_NAME_PATTERN.test(timer)) return { error: 'timer may contain only letters, digits, _ . and -, as agent names do.' };
  return { timer };
}

/** Pure. One record from the rows read. `registry` holds every ai_agents row with this exact name. */
export function buildRecord(
  timer: string, registry: RegistryRow[], override: OverrideRow | null, now: Date, suggestions: string[] = [],
): ReadTimerRegistryEntryOutput {
  const checkedAt = now.toISOString();
  if (registry.length > 1) {
    return {
      status: 'ambiguous', checked_at: checkedAt, timer_name: timer, ai_agents_ids: registry.map((r) => r.id),
      note: `${registry.length} registry rows share the name ${timer}, so there is no single entry to report. Each id is listed.`,
    };
  }
  const reg = registry[0] ?? null;
  if (!reg && !override) {
    return {
      status: 'not_found', checked_at: checkedAt, timer_name: timer, did_you_mean: suggestions.slice(0, SUGGESTIONS_CAP),
      note: `No registry row and no override row is named exactly ${timer}. Names are matched exactly, including case.`,
    };
  }

  const registrySchedule = reg && reg.schedule && reg.schedule.trim() ? reg.schedule : null;
  const overrideSchedule = override && override.active_schedule && override.active_schedule.trim() ? override.active_schedule : null;
  const notes: string[] = [];
  const filedAs = reg && override && override.agent_name !== reg.agent_name ? override.agent_name : null;
  if (!reg) notes.push(`There is an override row named ${override!.agent_name} but no registry row for it.`);
  if (filedAs) notes.push(`The override is filed under the scheduler's name ${filedAs}; it is paired with this registry row by the name map.`);
  if (reg && !registrySchedule) notes.push('The registry row has no schedule.');
  if (!override) notes.push('There is no override row for this timer, so the registry schedule is the one on record.');
  if (override && !override.enabled) {
    notes.push('The override row is switched off: the scheduler does not run this timer, and the Operations page ignores this override\'s schedule.');
  }
  if (override && !overrideSchedule) notes.push('The override row has no active schedule.');

  return {
    status: 'ok',
    checked_at: checkedAt,
    timer_name: timer,
    agent_name: reg ? reg.agent_name : null,
    registry_schedule: registrySchedule,
    enabled: reg ? Boolean(reg.enabled) : null,
    trigger_type: reg ? reg.trigger_type ?? null : null,
    override_schedule: override ? overrideSchedule ?? 'none' : 'none',
    override_enabled: override ? Boolean(override.enabled) : null,
    override_filed_as: filedAs,
    schedules_differ: registrySchedule !== null && overrideSchedule !== null && registrySchedule !== overrideSchedule,
    read_rows: { ai_agents_id: reg ? reg.id : null, cron_schedule_configs_id: override ? override.id : null },
    note: notes.length ? notes.join(' ') : null,
    judgment: JUDGMENT,
  };
}

/** `_` is a LIKE wildcard; the name pattern admits it, so escape it for the ignore-case lookup. */
const likeExact = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Names that match ignoring case, from both tables. Only asked when the exact lookup found nothing. */
async function suggest(timer: string): Promise<string[]> {
  const where = { agent_name: { [Op.iLike]: likeExact(timer) } };
  const [a, o] = await Promise.all([
    AiAgent.findAll({ where, attributes: ['agent_name'], limit: SUGGESTIONS_CAP, raw: true }),
    CronScheduleConfig.findAll({ where, attributes: ['agent_name'], limit: SUGGESTIONS_CAP, raw: true }),
  ]);
  const names = [...(a as unknown as Array<{ agent_name: string }>), ...(o as unknown as Array<{ agent_name: string }>)].map((r) => r.agent_name);
  return [...new Set(names)].sort();
}

/**
 * The only database reads this tool makes: one lookup in each table, by the timer's names (itself,
 * and its partner in the name map when it has one).
 */
async function readRows(timer: string): Promise<{ registry: RegistryRow[]; override: OverrideRow | null }> {
  const names = namesForTimer(timer);
  const [registry, overrides] = await Promise.all([
    AiAgent.findAll({
      where: { agent_name: { [Op.in]: names } },
      attributes: ['id', 'agent_name', 'schedule', 'enabled', 'trigger_type'],
      order: [['id', 'ASC']],
      limit: 5,
      raw: true,
    }),
    CronScheduleConfig.findAll({
      where: { agent_name: { [Op.in]: names } },
      attributes: ['id', 'agent_name', 'active_schedule', 'enabled'],
      order: [['agent_name', 'ASC']],
      limit: 5,
      raw: true,
    }),
  ]);
  // Same precedence as the Operations page (overridesByRegistryName): a row filed under the
  // registry name wins over one filed under the scheduler's name.
  const ovr = overrides as unknown as OverrideRow[];
  const regName = registryNameFor(timer);
  const override = ovr.find((o) => o.agent_name === regName) ?? ovr[0] ?? null;
  return { registry: registry as unknown as RegistryRow[], override };
}

async function run(args: ReadTimerRegistryEntryArgs, now: () => Date): Promise<string> {
  const resolved = resolveTimer(args?.timer);
  if ('error' in resolved) return JSON.stringify({ error: 'invalid_input', message: resolved.error });
  const { timer } = resolved;
  try {
    const { registry, override } = await readRows(timer);
    const suggestions = registry.length === 0 && !override ? await suggest(timer) : [];
    return JSON.stringify(buildRecord(timer, registry, override, now(), suggestions));
  } catch (e: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event: 'domain_tool_failed', outcome: 'failure',
      error_class: e instanceof Error ? e.constructor.name : 'UnknownError', context: { agent: AGENT_NAME, tool: TOOL_NAME },
    }));
    return JSON.stringify({ error: 'Tool execution failed', message: 'The timer registry could not be read right now.' });
  }
}

/** Run the tool. Returns JSON; never throws. Recorded against the agent like every other tool call. */
export async function readTimerRegistryEntry(args: ReadTimerRegistryEntryArgs = {}, now: () => Date = () => new Date()): Promise<string> {
  return withToolRecording({ agentName: AGENT_NAME, toolName: TOOL_NAME, surface: 'agent_domain_tool' }, () => run(args, now));
}
