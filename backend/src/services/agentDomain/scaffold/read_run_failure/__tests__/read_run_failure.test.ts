/**
 * read_run_failure (CC-20261221-wbaz), Ellis task 3. The bar it will meet in production is Quincy's
 * hand-labelled set of ~20 failures; these pin the reads, the shapes and the failure paths.
 * The mocked database throws on anything that is not a SELECT, so every test also proves no write.
 */
type Q = { sql: string; rep: Record<string, unknown> };
const mockQueries: Q[] = [];
let mockAnswer: (sql: string, rep: Record<string, unknown>) => unknown[] = () => [];
jest.mock('../../../../../config/database', () => ({
  sequelize: {
    query: async (sql: string, opts: { replacements: Record<string, unknown> }) => {
      if (!/^\s*SELECT\b/i.test(sql)) throw new Error(`not a read: ${sql.slice(0, 40)}`);
      mockQueries.push({ sql, rep: opts.replacements });
      return mockAnswer(sql, opts.replacements);
    },
  },
}));
const FAKE_T = { id: 'ro' };
const mockInReadOnly = jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(FAKE_T));
jest.mock('../../../readOnlyReads', () => ({ inReadOnlyTransaction: (fn: (t: unknown) => Promise<unknown>) => mockInReadOnly(fn) }));
const mockRecorded: Array<{ toolName: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { toolName: string }, run: () => Promise<unknown>) => { mockRecorded.push(ctx); return run(); },
}));

import { buildFailureAnswer, readRunFailure, resolveFailureArgs } from '../read_run_failure.handler';
import { readRunFailureSchema, TOOL_NAME } from '../read_run_failure.schema';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from '../../../domainAgentTools';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';

const ID = '11111111-2222-4333-8444-555555555555';
const NOW = new Date('2026-12-21T15:00:00.000Z');
const AT = '2026-12-18T12:30:05.000Z';
const parse = (s: string) => JSON.parse(s);
const failedRun = {
  id: ID, agent_id: 'a-1', agent_name: 'Dara', action: 'scan_failed_with_errors: 1 error(s)', reason: null,
  details: { errors: ['Request timed out after 30000ms'], error_class: 'TimeoutError' }, stack_trace: null, trace_id: 'tr-9',
  retry_of: 'r-0', result: 'failed', created_at: AT, duration_ms: 30012,
};

beforeEach(() => { mockQueries.length = 0; mockRecorded.length = 0; mockInReadOnly.mockClear(); mockAnswer = () => []; });

describe('resolveFailureArgs (pure)', () => {
  it('accepts the three sources and a UUID, trimmed and lower-cased', () => {
    expect(resolveFailureArgs({ source: ' agent_run ', failure_id: ` ${ID.toUpperCase()} ` })).toEqual({ source: 'agent_run', id: ID });
  });
  it.each([
    [{ source: 'agent_runs', failure_id: ID }, /source must be one of/],
    [{ source: 'dead_letter', failure_id: 'not-a-uuid' }, /UUID/],
    [{ source: 'campaign_error', failure_id: `${ID}' OR 1=1` }, /UUID/],
    [{}, /source/],
    [undefined, /source/],
  ])('rejects %p', (args, why) => {
    expect(resolveFailureArgs(args as never)).toEqual({ error: expect.stringMatching(why) });
  });
});

describe('buildFailureAnswer (pure)', () => {
  it('not_found and not_a_failure name the id and the source', () => {
    expect(buildFailureAnswer('dead_letter', ID, { found: false, reason: 'not_found' }, NOW))
      .toEqual(expect.objectContaining({ status: 'not_found', source: 'dead_letter', failure_id: ID }));
    expect(buildFailureAnswer('agent_run', ID, { found: false, reason: 'not_a_failure', result: 'success' }, NOW))
      .toEqual(expect.objectContaining({ status: 'not_a_failure', result: 'success', note: expect.stringContaining('success') }));
  });
});

describe('agent_run', () => {
  const answer = (sql: string, rep: Record<string, unknown>): unknown[] => {
    if (/WHERE l\.id = :id/.test(sql)) return [failedRun];
    if (/WHERE id = :rid/.test(sql)) return [{ id: 'r-0', result: 'failed', created_at: '2026-12-18T12:00:04.000Z' }];
    if (/result = 'success' AND created_at < :at/.test(sql)) return [{ id: 's-1', result: 'success', created_at: '2026-12-18T11:30:03.000Z' }];
    if (/created_at > :at AND created_at <= :to/.test(sql)) return [{ id: 'n-1', result: 'success', created_at: '2026-12-18T13:00:02.000Z' }];
    if (/retry_of = :id/.test(sql)) return [];
    if (/details->>'error_class'/.test(sql)) return [{ n: '3' }];
    if (/created_at > :since/.test(sql)) return [{ n: '2' }];
    if (/created_at >= :weekFrom/.test(sql)) return [{ n: '4' }];
    throw new Error(`unexpected read ${sql} ${JSON.stringify(rep)}`);
  };

  it('happy path: the failure as the tab shows it, plus last success, next run, retry_of and the counts', async () => {
    mockAnswer = answer;
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r.status).toBe('ok');
    expect(r.failure).toEqual(expect.objectContaining({
      source: 'agent_run', id: ID, job: 'Dara', error_text: 'Request timed out after 30000ms', error_class: 'TimeoutError', run_ref: 'tr-9',
    }));
    expect(r.context).toEqual(expect.objectContaining({
      job: 'Dara',
      last_success_before: { id: 's-1', at: '2026-12-18T11:30:03.000Z', result: 'success' },
      next_run_after: { id: 'n-1', at: '2026-12-18T13:00:02.000Z', result: 'success' },
      retry_of: { id: 'r-0', at: '2026-12-18T12:00:04.000Z', result: 'failed' },
      retries: [], consecutive_failures: 2, same_job_failures_7d: 4, same_error_class_7d: 3,
      consecutive_basis: expect.stringContaining('since its last success'),
    }));
    expect(r.read_rows.ai_agent_activity_logs).toEqual([ID, 's-1', 'n-1', 'r-0']);
    expect(r.judgment).toMatch(/Ellis/);
    expect(r).not.toHaveProperty('cause');
    expect(mockInReadOnly).toHaveBeenCalledTimes(1);
    expect(mockRecorded).toEqual([expect.objectContaining({ toolName: TOOL_NAME })]);
  });

  it('every context read is scoped to the agent and a time window (no unbounded scan of the activity log)', async () => {
    mockAnswer = answer;
    await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW);
    const contextReads = mockQueries.filter((q) => !/WHERE (l\.)?id = :(id|rid)/.test(q.sql));
    expect(contextReads.length).toBeGreaterThan(0);
    for (const q of contextReads) {
      expect(q.sql).toMatch(/agent_id = :agentId/);
      expect(q.sql).toMatch(/created_at (>|>=|<|<=) :/);
    }
  });

  it('no success in 30 days: in-a-row counts from the window start, and says so', async () => {
    mockAnswer = (sql, rep) => (/result = 'success' AND created_at < :at/.test(sql) ? [] : answer(sql, rep));
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r.context.last_success_before).toBeNull();
    expect(r.context.consecutive_basis).toMatch(/no success was recorded/);
  });

  it('no error class: same_error_class_7d is null and the note says why', async () => {
    mockAnswer = (sql, rep) => (/WHERE l\.id = :id/.test(sql) ? [{ ...failedRun, details: { errors: ['x'] } }] : answer(sql, rep));
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r.context.same_error_class_7d).toBeNull();
    expect(r.note).toMatch(/no error class/);
  });

  it('an activity row that succeeded is not_a_failure, and nothing more is read', async () => {
    mockAnswer = (sql) => (/WHERE l\.id = :id/.test(sql) ? [{ ...failedRun, result: 'success' }] : []);
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r).toEqual(expect.objectContaining({ status: 'not_a_failure', result: 'success' }));
    expect(mockQueries).toHaveLength(1);
  });

  it('a failed row with no agent: answered with empty context rather than refused', async () => {
    mockAnswer = (sql) => (/WHERE l\.id = :id/.test(sql) ? [{ ...failedRun, agent_id: null, agent_name: null }] : []);
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r.status).toBe('ok');
    expect(r.context.consecutive_failures).toBeNull();
    expect(r.note).toMatch(/not linked to an agent/);
  });

  it('idempotent: the same failure read twice gives the same answer', async () => {
    mockAnswer = answer;
    const a = await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW);
    const b = await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW);
    expect(a).toBe(b);
  });
});

describe('dead_letter', () => {
  const dl = { id: ID, job_name: 'campaignScheduler', label: 'Campaign scheduler', error_message: 'ECONNRESET', error_class: 'UpstreamUnavailable',
    error_stack: null, consecutive_failures: 5, resolved: false, resolved_at: null, created_at: AT };

  it('uses the row\'s own consecutive_failures; with no registry row of that name, says there is no run history', async () => {
    mockAnswer = (sql) => {
      if (/FROM dead_letter_jobs WHERE id = :id/.test(sql)) return [dl];
      if (/error_class = :c/.test(sql)) return [{ n: '1' }];
      if (/FROM dead_letter_jobs WHERE job_name/.test(sql)) return [{ n: '2' }];
      if (/FROM ai_agents WHERE agent_name IN/.test(sql)) return [];
      throw new Error(sql);
    };
    const r = parse(await readRunFailure({ source: 'dead_letter', failure_id: ID }, () => NOW));
    expect(r.failure).toEqual(expect.objectContaining({ source: 'dead_letter', job: 'campaignScheduler', error_class: 'UpstreamUnavailable' }));
    expect(r.context).toEqual(expect.objectContaining({ consecutive_failures: 5, same_job_failures_7d: 2, same_error_class_7d: 1, last_success_before: null, retries: [] }));
    expect(r.note).toMatch(/No registry row is named campaignScheduler/);
  });

  it('with exactly one registry row of that name, places the failure in its run history', async () => {
    mockAnswer = (sql) => {
      if (/FROM dead_letter_jobs WHERE id = :id/.test(sql)) return [dl];
      if (/COUNT/.test(sql)) return [{ n: '0' }];
      if (/FROM ai_agents WHERE agent_name IN/.test(sql)) return [{ id: 'a-7' }];
      if (/result = 'success'/.test(sql)) return [{ id: 's-7', result: 'success', created_at: '2026-12-18T10:00:00.000Z' }];
      return [];
    };
    const r = parse(await readRunFailure({ source: 'dead_letter', failure_id: ID }, () => NOW));
    expect(r.context.last_success_before).toEqual(expect.objectContaining({ id: 's-7' }));
    expect(r.read_rows).toEqual({ dead_letter_jobs: [ID], ai_agents: ['a-7'], ai_agent_activity_logs: ['s-7'] });
  });
});

describe('campaign_error', () => {
  it('component as the job, the identical message counted, no run history claimed', async () => {
    mockAnswer = (sql) => {
      if (/FROM campaign_errors e LEFT JOIN campaigns/.test(sql)) {
        return [{ id: ID, campaign_id: 'cmp-1', campaign_name: 'Red Carpet', component: 'emailSender', severity: 'high', error_message: '429 Too Many Requests',
          stack_trace: null, resolved: false, resolved_at: null, retry_count: 2, last_retry_at: AT, repair_attempt_id: null, created_at: AT }];
      }
      if (/error_message = :m/.test(sql)) return [{ n: '6' }];
      if (/FROM campaign_errors WHERE component/.test(sql)) return [{ n: '8' }];
      throw new Error(sql);
    };
    const r = parse(await readRunFailure({ source: 'campaign_error', failure_id: ID }, () => NOW));
    expect(r.failure).toEqual(expect.objectContaining({ source: 'campaign_error', job: 'emailSender' }));
    expect(r.context).toEqual(expect.objectContaining({ job: 'emailSender', consecutive_failures: null, same_job_failures_7d: 8, last_success_before: null }));
    expect(r.context.extra).toEqual(expect.objectContaining({ campaign: 'Red Carpet', same_message_7d: 6, retry_count: 2 }));
  });
});

describe('failure paths', () => {
  it('bad input reads nothing', async () => {
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: 'nope' }, () => NOW));
    expect(r.error).toBe('invalid_input');
    expect(mockInReadOnly).not.toHaveBeenCalled();
  });

  it('a row that does not exist is not_found', async () => {
    const r = parse(await readRunFailure({ source: 'campaign_error', failure_id: ID }, () => NOW));
    expect(r.status).toBe('not_found');
  });

  it('a database error (timeout, refused write) is an error payload, logged with its class, never a throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockAnswer = () => { throw new RangeError('canceling statement due to statement timeout'); };
    const r = parse(await readRunFailure({ source: 'agent_run', failure_id: ID }, () => NOW));
    expect(r).toEqual({ error: 'Tool execution failed', message: expect.stringContaining('could not be read') });
    expect(warn.mock.calls[0][0]).toContain('RangeError');
    warn.mockRestore();
  });
});

describe('registration', () => {
  it('is on Ellis\'s compiled list (executor: domainToolRunService.test), a capability entry, and two required inputs', () => {
    expect(domainAgentToolNames('PlatformDomainAgent')).toContain(TOOL_NAME);
    expect(DOMAIN_AGENT_TOOLS.PlatformDomainAgent).toContain(readRunFailureSchema);
    expect(TOOL_CAPABILITIES[TOOL_NAME]).toEqual(expect.objectContaining({ produces: [] }));
    expect(readRunFailureSchema.type === 'function' && readRunFailureSchema.function.parameters?.required).toEqual(['source', 'failure_id']);
  });
});
