/**
 * The Failures tab's readings, tested without a database.
 *
 * The tab exists so a person can label failures by hand. The ways it could mislead that
 * person are: a failure with a blank error (reads as "no error"), a list in an unstable order
 * (a label points at the wrong row on reload), a silently cut message, and a capped list read
 * as the whole story. Each gets a case.
 */
import {
  AgentRunRow, CampaignErrorRow, DeadLetterRow, FailureReadings, agentRunErrorClass, agentRunErrorText,
  buildFailures,
} from '../buildFailures';
import { ERROR_TEXT_MAX } from '../failuresTypes';

const NOW = new Date('2026-12-13T18:00:00.000Z');

function run(over: Partial<AgentRunRow> = {}): AgentRunRow {
  return {
    id: 'run-1', agent_name: 'LeadScoringAgent', action: 'score_leads', reason: null,
    details: { error: 'connect ETIMEDOUT' }, stack_trace: null, trace_id: 'trace-1',
    created_at: new Date('2026-12-13T10:00:00.000Z'), ...over,
  };
}

function dead(over: Partial<DeadLetterRow> = {}): DeadLetterRow {
  return {
    id: 'dl-1', job_name: 'briefingCron', label: 'Daily briefing', error_message: 'Mandrill 500',
    error_class: 'UpstreamUnavailable', error_stack: 'Error: Mandrill 500\n    at send', consecutive_failures: 3,
    resolved: false, created_at: new Date('2026-12-12T10:00:00.000Z'), ...over,
  };
}

function cerr(over: Partial<CampaignErrorRow> = {}): CampaignErrorRow {
  return {
    id: 'ce-1', component: 'scheduler', campaign_name: 'Red Carpet', severity: 'high',
    error_message: 'Template missing', stack_trace: null, resolved: true,
    created_at: new Date('2026-12-11T10:00:00.000Z'), ...over,
  };
}

function readings(over: Partial<FailureReadings> = {}): FailureReadings {
  return {
    now: NOW, days: 30, source: 'all', limit: 100,
    counts: { agent_run: 0, dead_letter: 0, campaign_error: 0 },
    agentRuns: [], deadLetters: [], campaignErrors: [], ...over,
  };
}

describe('agentRunErrorText', () => {
  it('prefers reason, then details.error, then a nested error message, then the stack', () => {
    expect(agentRunErrorText({ reason: 'quota exceeded', details: { error: 'x' }, stack_trace: null })).toBe('quota exceeded');
    expect(agentRunErrorText({ reason: null, details: { error: 'boom' }, stack_trace: null })).toBe('boom');
    expect(agentRunErrorText({ reason: '  ', details: { error: { message: 'nested' } }, stack_trace: null })).toBe('nested');
    expect(agentRunErrorText({ reason: null, details: { message: 'msg' }, stack_trace: null })).toBe('msg');
    expect(agentRunErrorText({ reason: null, details: null, stack_trace: 'TypeError: x is undefined\n  at y' }))
      .toBe('TypeError: x is undefined');
  });

  it('reads the orchestrator errors list, strings and objects, one per line', () => {
    expect(agentRunErrorText({ reason: null, details: { actions_taken: 0, errors: ['Reddit 429', '  ', 'timeout'] }, stack_trace: null }))
      .toBe('Reddit 429\ntimeout');
    expect(agentRunErrorText({ reason: null, details: { errors: [{ message: 'bad shape' }, { error: 'quota' }, { code: 7 }] }, stack_trace: null }))
      .toBe('bad shape\nquota\n{"code":7}');
  });

  it('falls back to the action name before saying nothing was recorded', () => {
    expect(agentRunErrorText({ reason: null, details: { errors: [] }, stack_trace: null, action: 'scan_failed_with_errors: 2 error(s)' }))
      .toBe('(no error text recorded; the run logged its action as "scan_failed_with_errors: 2 error(s)")');
  });

  it('says in words that no error was recorded rather than going blank', () => {
    expect(agentRunErrorText({ reason: null, details: [], stack_trace: null })).toBe('(the run recorded no error text)');
    expect(agentRunErrorText({ reason: null, details: 'not an object', stack_trace: '' })).toBe('(the run recorded no error text)');
  });

  it('reads an error class only from an object', () => {
    expect(agentRunErrorClass({ error_class: 'TimeoutError' })).toBe('TimeoutError');
    expect(agentRunErrorClass({ errorClass: 'RateLimitError' })).toBe('RateLimitError');
    expect(agentRunErrorClass(null)).toBeNull();
    expect(agentRunErrorClass(['TimeoutError'])).toBeNull();
  });
});

describe('buildFailures', () => {
  it('merges all three sources newest first with the fields a hand label needs', () => {
    const page = buildFailures(readings({
      agentRuns: [run()], deadLetters: [dead()], campaignErrors: [cerr()],
      counts: { agent_run: 1, dead_letter: 1, campaign_error: 1 },
    }));
    expect(page.items.map((i) => i.source)).toEqual(['agent_run', 'dead_letter', 'campaign_error']);
    expect(page.items[0]).toMatchObject({
      job: 'LeadScoringAgent', at: '2026-12-13T10:00:00.000Z', error_text: 'connect ETIMEDOUT',
      run_ref: 'trace-1', detail: 'action: score_leads', resolved: null,
    });
    expect(page.items[1]).toMatchObject({
      job: 'briefingCron', error_class: 'UpstreamUnavailable', run_ref: 'dl-1',
      detail: 'Daily briefing · 3 consecutive failures', resolved: false,
    });
    expect(page.items[2]).toMatchObject({ job: 'scheduler', detail: 'campaign: Red Carpet · severity: high', resolved: true });
    expect(page.generated_at).toBe(NOW.toISOString());
  });

  it('returns an empty list, not an error, when nothing failed', () => {
    const page = buildFailures(readings());
    expect(page.items).toEqual([]);
    expect(page.counts).toEqual({ agent_run: 0, dead_letter: 0, campaign_error: 0 });
  });

  it('keeps a stable order for failures recorded at the same instant', () => {
    const at = new Date('2026-12-13T09:00:00.000Z');
    const rows = { agentRuns: [run({ id: 'b', created_at: at, trace_id: null }), run({ id: 'a', created_at: at, trace_id: null })],
      deadLetters: [dead({ id: 'z', created_at: at })] };
    const first = buildFailures(readings(rows)).items.map((i) => i.id);
    const reversed = buildFailures(readings({ agentRuns: [...rows.agentRuns].reverse(), deadLetters: rows.deadLetters }))
      .items.map((i) => i.id);
    expect(first).toEqual(['a', 'b', 'z']);
    expect(reversed).toEqual(first);
  });

  it('falls back to the row id when a run has no trace id, so every failure is citable', () => {
    expect(buildFailures(readings({ agentRuns: [run({ trace_id: null })] })).items[0].run_ref).toBe('run-1');
  });

  it('names an agent missing from the registry instead of leaving the job blank', () => {
    expect(buildFailures(readings({ agentRuns: [run({ agent_name: null })] })).items[0].job)
      .toBe('(agent no longer in the registry)');
  });

  it('cuts an oversized message at the limit and says it did', () => {
    const long = 'x'.repeat(ERROR_TEXT_MAX + 1);
    const atLimit = 'y'.repeat(ERROR_TEXT_MAX);
    const page = buildFailures(readings({ deadLetters: [dead({ error_message: long }), dead({ id: 'dl-2', error_message: atLimit })] }));
    const byId = Object.fromEntries(page.items.map((i) => [i.id, i]));
    expect(byId['dl-1'].error_text).toHaveLength(ERROR_TEXT_MAX);
    expect(byId['dl-1'].error_text_truncated).toBe(true);
    expect(byId['dl-2'].error_text_truncated).toBe(false);
  });

  it('applies the limit after merging, and keeps the true counts', () => {
    const page = buildFailures(readings({
      limit: 2,
      agentRuns: [run()], deadLetters: [dead()], campaignErrors: [cerr()],
      counts: { agent_run: 40, dead_letter: 5, campaign_error: 900 },
    }));
    expect(page.items).toHaveLength(2);
    expect(page.counts.campaign_error).toBe(900);
  });

  it('filters to one source when asked', () => {
    const page = buildFailures(readings({
      source: 'dead_letter', agentRuns: [run()], deadLetters: [dead()], campaignErrors: [cerr()],
    }));
    expect(page.items.map((i) => i.source)).toEqual(['dead_letter']);
  });

  it('is deterministic: the same readings give the same page', () => {
    const r = readings({ agentRuns: [run()], deadLetters: [dead()], campaignErrors: [cerr()] });
    expect(buildFailures(r)).toEqual(buildFailures(r));
  });
});
