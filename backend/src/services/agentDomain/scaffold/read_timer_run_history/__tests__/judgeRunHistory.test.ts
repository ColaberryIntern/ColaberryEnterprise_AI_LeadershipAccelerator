/**
 * Ellis task 2's rule and verdicts (CC-20261221-wbaz). Pure: no database.
 * The rule approved by Ali on 2026-12-21: late after interval + max(10%, 5 min), silent after two intervals,
 * thresholds reported with every answer. AICOOStrategicCycle is the case an activity-log-only check gets wrong.
 */
import { classify, humanDuration, RULE_TEXT, thresholdsFor, type Thresholds } from '../livenessRule';
import { judgeRunHistory, scheduleToJudge, type ActivityRow, type RegistryRunRow, type RunHistoryRecord } from '../judgeRunHistory';
import type { OverrideRow } from '../../read_timer_registry_entry/read_timer_registry_entry.handler';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// Thursday 17 Dec 2026, 20:40 Central (CST, UTC-6).
const NOW = new Date('2026-12-18T02:40:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const reg = (over: Partial<RegistryRunRow> = {}): RegistryRunRow => ({
  id: 'a-1', agent_name: 'AICOOStrategicCycle', schedule: '*/30 * * * *', enabled: true, status: 'idle', trigger_type: 'cron',
  last_run_at: ago(10 * MIN), run_count: 6661, error_count: 0, created_at: new Date('2026-08-01T00:00:00Z'), ...over,
});
const ovr = (over: Partial<OverrideRow> = {}): OverrideRow => ({ id: 'c-1', agent_name: 'AICOOStrategicCycle', active_schedule: '0,30 * * * *', enabled: true, ...over });
const act = (id: string, msAgo: number, result = 'success', action = 'run'): ActivityRow => ({ id, action, result, created_at: ago(msAgo) });
const ok = (r: ReturnType<typeof judgeRunHistory>): RunHistoryRecord => { expect(r).toHaveProperty('status', 'ok'); return r as RunHistoryRecord; };
const th = (s: string, now = NOW): Thresholds => { const t = thresholdsFor(s, now); if ('error' in t) throw new Error(t.error); return t; };

describe('thresholdsFor: the approved numbers', () => {
  it('every 30 minutes: late after 35 minutes (5-minute floor beats 10%), silent after 60', () => {
    expect(th('*/30 * * * *')).toEqual({
      timezone: 'America/Chicago',
      last_expected_fire: '2026-12-18T02:30:00.000Z',
      previous_expected_fire: '2026-12-18T02:00:00.000Z',
      interval_ms: 30 * MIN, grace_ms: 5 * MIN, late_after_ms: 35 * MIN, silent_after_ms: 60 * MIN,
    });
  });

  it('weekly, Monday 07:45 Central: fire times are computed in the scheduler\'s zone, grace is 10% (16.8 hours)', () => {
    const t = th('45 7 * * 1');
    expect(t.last_expected_fire).toBe('2026-12-14T13:45:00.000Z');
    expect(t.previous_expected_fire).toBe('2026-12-07T13:45:00.000Z');
    expect(t.interval_ms).toBe(7 * DAY);
    expect(t.grace_ms).toBe(Math.round(0.1 * 7 * DAY));
    expect(t.late_after_ms).toBe(7 * DAY + 16.8 * HOUR);
    expect(t.silent_after_ms).toBe(14 * DAY);
  });

  it('weekdays only: on Monday the interval is the 3-day weekend gap it actually had', () => {
    const monday10am = new Date('2026-12-21T16:00:00.000Z');
    const t = th('0 9 * * 1-5', monday10am);
    expect(t.previous_expected_fire).toBe('2026-12-18T15:00:00.000Z');
    expect(t.interval_ms).toBe(3 * DAY);
  });

  it('boundary: a 5-minute schedule never goes silent before it is late (silent = max(2 intervals, late))', () => {
    const t = th('*/5 * * * *');
    expect(t.late_after_ms).toBe(10 * MIN);
    expect(t.silent_after_ms).toBe(10 * MIN);
  });

  it('failure path: an unreadable expression is an error, not thresholds', () => {
    expect(thresholdsFor('not a cron', NOW)).toEqual({ error: expect.stringContaining('not a cron') });
  });
});

describe('classify: boundaries', () => {
  const t = { late_after_ms: 35 * MIN, silent_after_ms: 60 * MIN };
  it.each([[0, 'on_time'], [35 * MIN, 'on_time'], [35 * MIN + 1, 'late'], [60 * MIN - 1, 'late'], [60 * MIN, 'silent']])('%d ms -> %s', (ms, want) => {
    expect(classify(ms as number, t)).toBe(want);
  });
  it('humanDuration reads in words', () => {
    expect(humanDuration(35 * MIN)).toBe('35 minutes');
    expect(humanDuration(7 * DAY + 16.8 * HOUR)).toBe('7 days 16.8 hours');
  });
});

describe('scheduleToJudge: the schedule the scheduler actually uses', () => {
  it('an override that is on wins; one that is off or blank falls back to the registry', () => {
    expect(scheduleToJudge(reg(), ovr())).toEqual({ schedule: '0,30 * * * *', from: 'override' });
    expect(scheduleToJudge(reg(), ovr({ enabled: false }))).toEqual({ schedule: '*/30 * * * *', from: 'registry' });
    expect(scheduleToJudge(reg(), ovr({ active_schedule: '  ' }))).toEqual({ schedule: '*/30 * * * *', from: 'registry' });
    expect(scheduleToJudge(reg({ schedule: '' }), null)).toEqual({ schedule: null, from: null });
  });
});

describe('judgeRunHistory', () => {
  it('AICOOStrategicCycle: current last_run_at and ZERO activity rows is on_time, not silent', () => {
    const r = ok(judgeRunHistory('AICOOStrategicCycle', [reg()], ovr(), [], NOW));
    expect(r.verdict).toBe('on_time');
    expect(r.evidence).toEqual(expect.objectContaining({ latest_from: 'ai_agents.last_run_at', elapsed_ms: 10 * MIN, records_agree: null }));
    expect(r.evidence.activity_log).toEqual(expect.objectContaining({ rows_read: 0, latest_at: null, on_its_own: null }));
    expect(r.note).toMatch(/trackAgentRun/);
    expect(r.schedule_judged).toEqual(expect.objectContaining({ schedule: '0,30 * * * *', from: 'override' }));
  });

  it('every ok answer carries the rule and its thresholds', () => {
    const r = ok(judgeRunHistory('AICOOStrategicCycle', [reg()], null, [], NOW));
    expect(r.rule).toBe(RULE_TEXT);
    expect(r.thresholds).toEqual(expect.objectContaining({ late_after_ms: 35 * MIN, silent_after_ms: 60 * MIN }));
    expect(r.judgment).toMatch(/person/);
  });

  it.each([
    [36 * MIN, 'late'],
    [60 * MIN, 'silent'],
    [34 * MIN, 'on_time'],
  ])('last run %d ms ago on a 30-minute schedule -> %s', (msAgo, want) => {
    expect(ok(judgeRunHistory('X', [reg({ last_run_at: ago(msAgo as number) })], null, [], NOW)).verdict).toBe(want);
  });

  it('the more recent record wins, and a disagreement between the records is named', () => {
    const r = ok(judgeRunHistory('X', [reg({ last_run_at: ago(3 * HOUR) })], null, [act('l-1', 5 * MIN), act('l-0', 40 * MIN, 'failed')], NOW));
    expect(r.verdict).toBe('on_time');
    expect(r.evidence.latest_from).toBe('ai_agent_activity_logs');
    expect(r.evidence.registry.on_its_own).toBe('silent');
    expect(r.evidence.activity_log).toEqual(expect.objectContaining({ on_its_own: 'on_time', failed_in_rows_read: 1, rows_read: 2, latest_result: 'success' }));
    expect(r.evidence.records_agree).toBe(false);
    expect(r.note).toMatch(/disagree/);
    expect(r.read_rows.activity_log_ids).toEqual(['l-1', 'l-0']);
  });

  it.each([
    ['disabled', { enabled: false }, /disabled/],
    ['paused', { status: 'paused' }, /paused/],
  ])('%s on the registry row -> not_expected', (_n, over, why) => {
    const r = ok(judgeRunHistory('X', [reg({ ...over, last_run_at: ago(9 * DAY) })], null, [], NOW));
    expect(r.verdict).toBe('not_expected');
    expect(r.verdict_reason).toMatch(why);
  });

  it('override switched off -> not_expected (the scheduler does not run it)', () => {
    const r = ok(judgeRunHistory('X', [reg({ last_run_at: ago(9 * DAY) })], ovr({ enabled: false }), [], NOW));
    expect(r.verdict).toBe('not_expected');
    expect(r.verdict_reason).toMatch(/override is switched off/);
  });

  it('no schedule anywhere -> not_expected, and no thresholds (the rule text is still there)', () => {
    const r = ok(judgeRunHistory('AuditAgent', [reg({ agent_name: 'AuditAgent', schedule: null, trigger_type: 'event_driven', last_run_at: null })], null, [], NOW));
    expect(r.verdict).toBe('not_expected');
    expect(r.verdict_reason).toMatch(/event_driven/);
    expect(r.thresholds).toBeNull();
    expect(r.rule).toBe(RULE_TEXT);
  });

  it('short-name override: filed_as is named and the override schedule is judged', () => {
    const r = ok(judgeRunHistory('AdmissionsAssistantAgent',
      [reg({ agent_name: 'AdmissionsAssistantAgent', schedule: '*/10 * * * *' })],
      ovr({ agent_name: 'AdmissionsAssistant', active_schedule: '4,14,24,34,44,54 * * * *' }), [], NOW));
    expect(r.schedule_judged).toEqual(expect.objectContaining({ from: 'override', override_filed_as: 'AdmissionsAssistant', schedule: '4,14,24,34,44,54 * * * *' }));
    expect(r.note).toMatch(/scheduler's name AdmissionsAssistant/);
  });

  it('only an override row, no registry row -> cannot_tell, and the missing row is the finding', () => {
    const r = ok(judgeRunHistory('Ghost', [], ovr({ agent_name: 'Ghost' }), [], NOW));
    expect(r.verdict).toBe('cannot_tell');
    expect(r.verdict_reason).toMatch(/no registry row/);
  });

  it('boundary: registered 20 minutes ago with no run yet -> cannot_tell, not silent', () => {
    const r = ok(judgeRunHistory('New', [reg({ last_run_at: null, created_at: ago(20 * MIN) })], null, [], NOW));
    expect(r.verdict).toBe('cannot_tell');
    expect(r.verdict_reason).toMatch(/not had a full interval/);
  });

  it('never ran, registered months ago -> silent, measured from registration', () => {
    const r = ok(judgeRunHistory('Never', [reg({ last_run_at: null })], null, [], NOW));
    expect(r.verdict).toBe('silent');
    expect(r.verdict_reason).toMatch(/No run on record from either source/);
    expect(r.evidence.latest_run_at).toBeNull();
  });

  it('failure path: an unreadable schedule -> cannot_tell, with the reason in the note', () => {
    const r = ok(judgeRunHistory('X', [reg({ schedule: 'every tuesday' })], null, [], NOW));
    expect(r.verdict).toBe('cannot_tell');
    expect(r.note).toMatch(/could not be read as a cron expression/);
  });

  it('clock skew: a run stamped in the future counts as just now, and says so', () => {
    const r = ok(judgeRunHistory('X', [reg({ last_run_at: new Date(NOW.getTime() + 2 * MIN) })], null, [], NOW));
    expect(r.verdict).toBe('on_time');
    expect(r.evidence.elapsed_ms).toBe(0);
    expect(r.note).toMatch(/clock skew/);
  });

  it('not_found and ambiguous still carry the rule', () => {
    expect(judgeRunHistory('Nope', [], null, [], NOW)).toEqual(expect.objectContaining({ status: 'not_found', rule: RULE_TEXT }));
    expect(judgeRunHistory('Twin', [reg({ id: 'a-1' }), reg({ id: 'a-2' })], null, [], NOW))
      .toEqual(expect.objectContaining({ status: 'ambiguous', ai_agents_ids: ['a-1', 'a-2'], rule: RULE_TEXT }));
  });

  it('idempotent: the same rows at the same moment give the same answer', () => {
    const rows = [act('l-1', 5 * MIN)];
    expect(judgeRunHistory('X', [reg()], ovr(), rows, NOW)).toEqual(judgeRunHistory('X', [reg()], ovr(), rows, NOW));
  });

  it('recent_activity shows at most 10 rows, newest first, while read_rows lists every id read', () => {
    const rows = Array.from({ length: 12 }, (_, i) => act(`l-${i}`, (i + 1) * MIN));
    const r = ok(judgeRunHistory('X', [reg()], null, [...rows].reverse(), NOW));
    expect(r.recent_activity).toHaveLength(10);
    expect(r.recent_activity[0].id).toBe('l-0');
    expect(r.read_rows.activity_log_ids).toHaveLength(12);
  });
});
