/**
 * Ellis task 1's rules on the platform. The answer cases are Quincy Ninying's own acceptance and failure
 * cases (platform-reliability-agent, test/timerWatched.test.ts and task1RunPlan.test.ts), carried over so the
 * port is held to what they expect. Timers and rows are made up; none is from the task 1 answer key.
 */
import fs from 'fs';
import path from 'path';
import { SCHEDULER_REGISTRY_SCAN } from '../../../../data/platformOperations/schedulerRegistryScan';
import { TIMER_SCAN } from '../../../../data/platformOperations/timerScan';
import { render, scanFromDisk } from '../../../../scripts/scanSchedulerRegistry';
import { scanSchedulerRegistry } from '../scanSchedulerRegistry';
import { buildTimerRunPlan } from '../timerRunPlan';
import { answerTimer, notAScheduleCautions, type TimerRead } from '../timerWatched';
import { buildTimerWatchReport } from '../timerWatchReport';
import type { PlannedTimer } from '../timerWatchTypes';

const SRC = path.resolve(__dirname, '..', '..', '..', '..');
const SCHED = 'backend/src/services/aiOpsScheduler.ts';

const timer = (name: string, schedule: string | null, ref: string, how: PlannedTimer['how'], look_up: string | null = name): PlannedTimer =>
  ({ timer: name, ref, source: 'registry', schedule, how, look_up });
const TIMERS = [
  timer('Alpha', '0 7 * * 1', 's:10', 'runAgent'),
  timer('Bravo', '15 6 * * *', 's:20', 'cron_instrumentation'),
  timer('Bravo', '30 6 * * *', 's:21', 'cron_instrumentation'),
  timer('Charlie', '*/10 * * * *', 'server.ts:99', 'none', null),
  timer('Delta', '0 * * * *', 's:30', 'trackAgentRun'),
  timer('Echo', '0 1 * * *', 's:40', 'director_gate'),
  timer('Foxtrot', '0 2 * * *', 's:50', 'unknown', null),
  timer('Golf', '5 * * * *', 's:60', 'runAgent', 'GolfAgent'),
];
const ok = (name: string, over: Record<string, unknown> = {}): TimerRead => ({
  run_id: 'run-1', read_at: '2026-12-29T15:00:00Z',
  output: {
    status: 'ok', checked_at: 'x', timer_name: name, agent_name: name, registry_schedule: '0 7 * * 1', enabled: true, trigger_type: 'cron',
    override_schedule: 'none', override_enabled: null, override_filed_as: null, schedules_differ: false,
    read_rows: { ai_agents_id: 'a-1', cron_schedule_configs_id: null }, note: null, judgment: 'x', ...over,
  } as TimerRead['output'],
});
const other = (output: unknown): TimerRead => ({ run_id: 'run-1', read_at: 'x', output: output as TimerRead['output'] });
const ask = (ref: string, read: TimerRead | null) => answerTimer(TIMERS.find((t) => t.ref === ref)!, TIMERS, read);
const override = (schedule: string, enabled = true) => ({ override_schedule: schedule, override_enabled: enabled, read_rows: { ai_agents_id: 'a-1', cron_schedule_configs_id: 'c-1' } });

describe('one timer, one answer', () => {
  it.each<[string, string, TimerRead | null, string, string]>([
    ['a cron, enabled row whose wrapper records runs', 's:10', ok('Alpha'), 'watched', 'watched'],
    ['a row that is not cron', 's:20', ok('Bravo', { trigger_type: 'event_driven' }), 'not_watched', 'not_a_cron_row'],
    ['a disabled row', 's:10', ok('Alpha', { enabled: false }), 'not_watched', 'row_disabled'],
    ['a site whose runs land on no row', 'server.ts:99', null, 'not_watched', 'no_row_records_its_runs'],
    ['no row by that name', 's:10', other({ status: 'not_found', checked_at: 'x', timer_name: 'Alpha', did_you_mean: [], note: 'n' }), 'not_watched', 'no_registry_row'],
    ['an override with no registry row', 's:10', ok('Alpha', { agent_name: null, trigger_type: null, enabled: null, registry_schedule: null, override_schedule: '5 * * * *', override_enabled: true, read_rows: { ai_agents_id: null, cron_schedule_configs_id: 'c-1' } }), 'not_watched', 'no_registry_row'],
    ['a counters-only wrapper', 's:30', ok('Delta'), 'watched', 'watched_lateness_only'],
    ['a counters-only wrapper with no row schedule', 's:30', ok('Delta', { registry_schedule: null }), 'not_watched', 'check_can_judge_nothing'],
    ['a director gate, which can never alert', 's:40', ok('Echo'), 'not_watched', 'check_can_never_alert'],
    ['an unknown wrapper, whatever was read', 's:50', ok('Foxtrot'), 'cannot_tell', 'wrapper_unknown'],
    ['no read at all', 's:10', null, 'cannot_tell', 'registry_not_read'],
    ['a read that failed', 's:10', other({ error: 'Tool execution failed', message: 'could not be read right now' }), 'cannot_tell', 'registry_not_read'],
    ['two rows with one name', 's:10', other({ status: 'ambiguous', checked_at: 'x', timer_name: 'Alpha', ai_agents_ids: ['a', 'b'], note: '2 rows' }), 'cannot_tell', 'registry_ambiguous'],
    ['a read of the wrong row', 's:60', ok('Golf'), 'cannot_tell', 'registry_read_wrong_row'],
    ['a row with no trigger type', 's:10', ok('Alpha', { trigger_type: null }), 'cannot_tell', 'row_trigger_unknown'],
  ])('%s', (_label, ref, read, verdict, reason) => {
    expect(ask(ref, read)).toEqual(expect.objectContaining({ verdict, reason }));
  });

  it('names both schedules when the override and the registry differ, and which one the check judges by', () => {
    const a = ask('s:10', ok('Alpha', { registry_schedule: '45 6 * * 1', ...override('45 7 * * 1') }));
    expect(a.schedule.runs_on).toBe('45 7 * * 1');
    expect(a.schedule.says).toContain('runs 45 7 * * 1 per override; registry says 45 6 * * 1');
    expect(a.schedule.says).toContain("judges lateness by the registry's 45 6 * * 1, not 45 7 * * 1");
  });

  it('an override that is off is a limit, and the row still decides the verdict', () => {
    const a = ask('s:10', ok('Alpha', override('0 7 * * 1', false)));
    expect(a.verdict).toBe('watched');
    expect(a.schedule.runs_on).toBeNull();
    expect(a.limits.join()).toMatch(/switches this timer off/);
  });

  it('a watched answer carries its limit, and shared rows are said to be shared', () => {
    expect(ask('s:10', ok('Alpha')).limits.join()).toMatch(/never run cannot be caught late until it runs once/);
    expect(ask('s:21', ok('Bravo')).limits.join()).toMatch(/2 timers share row Bravo/);
  });

  it('cautions about a site that may not be a schedule, without changing the verdict', () => {
    const at = (schedule: string | null, ref = 'backend/src/services/x.ts:1') => notAScheduleCautions({ schedule, ref }).length;
    expect([at('999 ms'), at('1000 ms'), at('*/5 * * * *'), at(null)]).toEqual([1, 0, 0, 0]);
    const ref = 'backend/src/scripts/drill/example.ts:12';
    const t: PlannedTimer = { timer: ref, ref, source: 'unnamed_site', schedule: '50 ms', how: 'none', look_up: null };
    expect(answerTimer(t, [t], null)).toEqual(expect.objectContaining({ verdict: 'not_watched', limits: [expect.stringMatching(/by hand/), expect.stringMatching(/50 ms/)] }));
  });
});

describe('the scheduler registry scan', () => {
  const ORCH = `
    export async function runAlpha() { return runAgent('AlphaRow', go); }
    export async function runConst() { return runAgent(SOME_NAME, go); }
    export async function runOwn() { const a = await AiAgent.findOne({ where: { agent_name: 'OwnRow' } }); }
    export async function runBare() { await go(); }`;
  const sched = (runner: string, name = 'T') => `
    const UNINSTRUMENTED_AGENTS = new Set(['Gap']);
    export const SCHEDULE_REGISTRY: E[] = [{ agentName: '${name}', hardcodedSchedule: '0 * * * *', runner: ${runner}, label: 'L' }];
    const DYNAMIC_SCHEDULE_REGISTRY: D[] = [{ agentName: 'Dyn', hardcodedSchedule: '1 * * * *', dynamicImport: async () => {}, label: 'D' }];`;

  it.each([
    ['runAlpha', 'T', 'runAgent', 'AlphaRow'],
    ['runConst', 'T', 'runAgent', null],
    ['runOwn', 'T', 'own_row', 'OwnRow'],
    ['runBare', 'T', 'unknown', null],
    ['runMissing', 'T', 'unknown', null],
    ["() => trackAgentRun('Tracked', go)", 'T', 'trackAgentRun', 'Tracked'],
    ["async () => { const m = await import('./workforce/directorActions'); return m.go(); }", 'T', 'director_gate', 'T'],
    ['runBare', 'Gap', 'cron_instrumentation', 'Gap'],
  ])('runner %s of %s records as %s on row %s', (runner, name, how, row) => {
    const [first, dyn] = scanSchedulerRegistry(sched(runner, name), ORCH);
    expect(first).toEqual(expect.objectContaining({ agentName: name, how, row }));
    expect(dyn).toEqual(expect.objectContaining({ agentName: 'Dyn', how: 'cron_instrumentation', row: 'Dyn' }));
  });

  it('is an error, never a shorter list, when the source changes shape', () => {
    expect(() => scanSchedulerRegistry(sched('runAlpha').replace('DYNAMIC_SCHEDULE_REGISTRY', 'RENAMED'), ORCH)).toThrow(/DYNAMIC_SCHEDULE_REGISTRY not found/);
    expect(() => scanSchedulerRegistry(sched('runAlpha').replace("hardcodedSchedule: '0 * * * *'", 'hardcodedSchedule: EVERY'), ORCH)).toThrow(/entry 1 cannot be read/);
  });

  it('the committed file describes the source as it stands. If this fails: npx ts-node backend/src/scripts/scanSchedulerRegistry.ts', () => {
    const file = fs.readFileSync(path.join(SRC, 'data', 'platformOperations', 'schedulerRegistryScan.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(file).toBe(render(scanFromDisk()));
  });
});

describe('the run plan', () => {
  const site = (file: string, line: number, schedule: string | null, reportsAs: string | null) => ({ file, line, kind: 'cron' as const, schedule, reportsAs });
  const sites = [site(SCHED, 40, null, null), site(SCHED, 50, null, null), site('backend/src/server.ts', 1, '* * * * *', null), site('a.ts', 1, '7 * * * *', 'Sync'), site('b.ts', 1, '9 * * * *', 'Sync')];
  const registry = [
    { registry: 'SCHEDULE_REGISTRY' as const, agentName: 'Dup', label: 'one', schedule: '1 * * * *', how: 'cron_instrumentation' as const, row: 'Dup' },
    { registry: 'SCHEDULE_REGISTRY' as const, agentName: 'Dup', label: 'two', schedule: '2 * * * *', how: 'cron_instrumentation' as const, row: 'Dup' },
    { registry: 'SCHEDULE_REGISTRY' as const, agentName: 'Const', label: 'c', schedule: '3 * * * *', how: 'runAgent' as const, row: null },
  ];

  it('one timer per entry and per site, the two starter lines replaced, shared rows read once', () => {
    const p = buildTimerRunPlan(sites, registry);
    expect(p.counts).toEqual({ timers: 6, registry: 3, named_site: 2, unnamed_site: 1, look_ups: 2 });
    expect(p.look_ups).toEqual(['Dup', 'Sync']);
    expect(p.timers.find((t) => t.timer === 'Const')).toEqual(expect.objectContaining({ how: 'unknown', look_up: null }));
    expect(p.counts.named_site + p.counts.unnamed_site + p.starter_sites).toBe(p.page_sites);
  });

  it('refuses a scan that lost a starter line, and two timers with one reference', () => {
    expect(() => buildTimerRunPlan(sites.slice(1), registry)).toThrow(/2 registry starter lines/);
    expect(() => buildTimerRunPlan(sites, [registry[0], registry[0]])).toThrow(/share one source reference/);
  });

  it('builds from the real source, and every timer in it gets exactly one answer', () => {
    const p = buildTimerRunPlan(TIMER_SCAN.sites, SCHEDULER_REGISTRY_SCAN);
    expect(p.counts.registry).toBe(SCHEDULER_REGISTRY_SCAN.length);
    expect(p.counts.named_site + p.counts.unnamed_site + 2).toBe(TIMER_SCAN.sites.length);
    const r = buildTimerWatchReport(p, new Map(p.look_ups.map((n) => [n, ok(n)])), { sites: 1, unwatched: 1 });
    expect(r.answers).toHaveLength(p.counts.timers);
    expect(r.totals.watched + r.totals.not_watched + r.totals.cannot_tell).toBe(p.counts.timers);
    expect(r.failed_reads).toEqual([]);
    // The one wrapper the scan cannot follow to a row. Kes accepted it as a named exception (28 Dec).
    expect(r.answers.filter((a) => a.verdict === 'cannot_tell').map((a) => a.timer)).toEqual(['DeptCampaignPerformanceAgent']);
  });

  it('counts call sites the way the page does, and lists reads that failed or were not recorded', () => {
    const p = buildTimerRunPlan(sites, registry);
    const r = buildTimerWatchReport(p, new Map([['Dup', other({ error: 'x', message: 'down' })], ['Sync', { ...ok('Sync'), run_id: null }]]), { sites: 5, unwatched: 3 });
    // server.ts names nothing, and the two starter lines name nothing; both Sync sites are watched.
    expect(r.sites.ellis).toEqual({ sites: 5, unwatched: 3 });
    expect(r.failed_reads).toEqual(['Dup', 'Sync']);
  });
});

describe('the platform behaviour these answers rest on', () => {
  const src = fs.readFileSync(path.join(SRC, 'services', 'cronHealthAlertService.ts'), 'utf8');
  it('the check still reads only enabled cron rows, and judges by the row schedule and last run', () => {
    // If one of these changes, the answers in timerWatched.ts are wrong and must change with it.
    expect(src).toMatch(/where: \{ trigger_type: 'cron', enabled: true \}/);
    expect(src).toMatch(/schedule: agent\.schedule/);
    expect(src).toMatch(/if \(input\.schedule && input\.lastRunAt\)/);
    expect(src).toMatch(/const MIN_SAMPLE_SIZE = 5;/);
  });
});
