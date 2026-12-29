/** One batch, one sign-off (change request 65be66d8): who may, when it is refused, and what a failure leaves behind. */
const mockBatch = { create: jest.fn(), update: jest.fn(), findOne: jest.fn(), findAll: jest.fn() };
jest.mock('../../../models/AgentDomainToolRunBatch', () => ({ __esModule: true, default: mockBatch }));
const mockCount = jest.fn();
jest.mock('../../../models/AgentDomainToolRun', () => ({ __esModule: true, default: { count: (...a: unknown[]) => mockCount(...a) } }));
const mockFleet = jest.fn();
jest.mock('../../platformOperations/fleetService', () => ({ getFleetPanels: () => mockFleet() }));
const mockRun = jest.fn();
const mockAgent = jest.fn();
jest.mock('../domainToolRunService', () => ({
  ...jest.requireActual('../domainToolRunService'),
  runDomainTool: (...a: unknown[]) => mockRun(...a),
  loadAgent: (...a: unknown[]) => mockAgent(...a),
}));

import { UniqueConstraintError } from 'sequelize';
import { DomainToolRunError } from '../domainToolRunService';
import { domainAgentToolNames } from '../domainAgentTools';
import {
  BATCH_TASKS, executeBatch, getToolRunBatch, listToolRunBatches, reviewToolRunBatch, sourceCommit, startToolRunBatch,
} from '../toolRunBatchService';
import type { TimerRunPlan } from '../../platformOperations/timerWatch/timerWatchTypes';

const TOOL = 'read_timer_registry_entry';
const AGENT = { id: 'agent-1', agent_name: 'PlatformDomainAgent', enabled: true, tools_granted: [TOOL] };
const COMMIT = 'a'.repeat(40);
const row = (o: Record<string, unknown> = {}) => ({
  id: 'b1', agent_id: AGENT.id, tool_name: TOOL, task_id: BATCH_TASKS[TOOL], source_commit: COMMIT, status: 'complete', started_by: 'builder@example.com',
  planned_runs: 2, report: { failed_reads: [] }, failure_class: null, review_verdict: null, review_note: null, reviewed_by: null, reviewed_at: null,
  created_at: new Date('2026-12-29T20:00:00Z'), finished_at: null, ...o,
});
const PLAN: TimerRunPlan = {
  timers: ['One', 'Two'].map((n) => ({ timer: n, ref: n, source: 'named_site' as const, schedule: '0 * * * *', how: 'cron_instrumentation' as const, look_up: n })),
  look_ups: ['One', 'Two'], page_sites: 4, starter_sites: 2, counts: { timers: 2, look_ups: 2, registry: 0, named_site: 2, unnamed_site: 0 },
};
const answer = (timer: string) => ({
  status: 'ok', checked_at: 'x', timer_name: timer, agent_name: timer, registry_schedule: '0 * * * *', enabled: true, trigger_type: 'cron',
  override_schedule: 'none', override_enabled: null, override_filed_as: null, schedules_differ: false, read_rows: { ai_agents_id: 'a', cron_schedule_configs_id: null }, note: null, judgment: '',
});

const ENV = { ...process.env };
let warn: jest.SpyInstance;
beforeEach(() => {
  jest.resetAllMocks();
  process.env.TOOL_GRANT_APPROVERS = 'ali@example.com,kes@example.com';
  process.env.SOURCE_COMMIT = COMMIT;
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockAgent.mockResolvedValue(AGENT);
  mockCount.mockResolvedValue(2);
  mockFleet.mockResolvedValue({ coverage: { timer_sites: 4, untracked_sites: 2 } });
  mockBatch.update.mockResolvedValue([1]);
  mockRun.mockImplementation(async (i: { args: { timer: string } }) => ({ id: `run-${i.args.timer}`, created_at: 'x', recorded: true, result: answer(i.args.timer) }));
});
afterEach(() => warn.mockRestore());
afterAll(() => { process.env = ENV; });

describe('running a batch', () => {
  it('makes every run itself, as the machine, tied to the batch, and writes the report once', async () => {
    await executeBatch('b1', AGENT, TOOL, PLAN);
    expect(mockRun).toHaveBeenCalledTimes(2);
    expect(mockRun).toHaveBeenCalledWith({
      agentId: AGENT.id, toolName: TOOL, args: { timer: 'One' }, batchId: 'b1', surface: 'agent_batch',
      runBy: { kind: 'machine', identity: 'agent_runtime:PlatformDomainAgent' },
    });
    const [fields, where] = mockBatch.update.mock.calls[0];
    expect(fields).toEqual(expect.objectContaining({ status: 'complete', report: expect.objectContaining({ totals: { watched: 2, not_watched: 0, cannot_tell: 0 }, failed_reads: [] }) }));
    expect(fields.report.answers[0].run_id).toBe('run-One');
    expect(where).toEqual({ where: { id: 'b1', status: 'running' } }); // a batch already marked Interrupted is not overwritten
  });

  it('stops and records why when a run is refused half way, and does not go on to the next', async () => {
    mockRun.mockRejectedValueOnce(new DomainToolRunError('AgentDisabled', 'off'));
    await executeBatch('b1', AGENT, TOOL, PLAN);
    expect(mockRun).toHaveBeenCalledTimes(1);
    expect(mockBatch.update.mock.calls[0][0]).toEqual(expect.objectContaining({ status: 'failed', failure_class: 'AgentDisabled' }));
  });

  it('a run that could not be recorded completes the batch but is listed as a failed read', async () => {
    mockRun.mockResolvedValueOnce({ id: null, created_at: 'x', recorded: false, result: answer('One') });
    await executeBatch('b1', AGENT, TOOL, PLAN);
    expect(mockBatch.update.mock.calls[0][0].report.failed_reads).toEqual(['One']);
  });

  it('never rejects, even when the failure itself cannot be written', async () => {
    mockRun.mockRejectedValue(new Error('db'));
    mockBatch.update.mockRejectedValue(new Error('db'));
    await expect(executeBatch('b1', AGENT, TOOL, PLAN)).resolves.toBeUndefined();
    expect(warn.mock.calls.map((c) => c[0]).join()).toContain('domain_tool_batch_not_closed');
  });
});

describe('starting a batch', () => {
  const start = (o = {}) => startToolRunBatch({ agentId: AGENT.id, toolName: TOOL, startedBy: 'builder@example.com', ...o });

  it('records the commit, the task and who asked, and clears a batch a restart left behind', async () => {
    mockBatch.create.mockResolvedValue(row({ status: 'running' }));
    const { started, batch } = await start();
    expect(started).toBe(true);
    expect(batch).toEqual(expect.objectContaining({ status: 'running', source_commit: COMMIT }));
    expect(batch).not.toHaveProperty('report');
    expect(mockBatch.create).toHaveBeenCalledWith(expect.objectContaining({ source_commit: COMMIT, started_by: 'builder@example.com', task_id: BATCH_TASKS[TOOL], status: 'running' }));
    expect(mockBatch.update.mock.calls[0]).toEqual([
      expect.objectContaining({ status: 'failed', failure_class: 'Interrupted' }), { where: expect.objectContaining({ status: 'running', created_at: expect.anything() }) },
    ]);
    // The runs go on after the answer. Let them finish here, on the real source plan, so none leaks into the next test.
    while (mockBatch.update.mock.calls.length < 2) await new Promise((r) => { setImmediate(r); });
    const planned = mockBatch.create.mock.calls[0][0].planned_runs;
    expect(planned).toBeGreaterThan(100);
    expect(mockRun).toHaveBeenCalledTimes(planned);
    expect(mockBatch.update.mock.calls[1][0].status).toBe('complete');
  });

  it('a second start while one runs returns that one and makes no runs', async () => {
    mockBatch.create.mockRejectedValue(new UniqueConstraintError({}));
    mockBatch.findOne.mockResolvedValue(row({ id: 'already', status: 'running' }));
    expect(await start()).toEqual({ started: false, batch: expect.objectContaining({ id: 'already' }) });
    expect(mockRun).not.toHaveBeenCalled();
  });

  it.each([
    ['a tool with no batch task', {}, { toolName: 'read_run_failure' }, 'NoBatchTask'],
    ['no person', {}, { startedBy: ' ' }, 'ValidationError'],
    ['an agent switched off', { enabled: false }, {}, 'AgentDisabled'],
    ['a tool not granted', { tools_granted: [] }, {}, 'ToolNotGranted'],
  ])('refuses %s before writing anything', async (_l, agent, input, errorClass) => {
    mockAgent.mockResolvedValue({ ...AGENT, ...agent });
    await expect(start(input)).rejects.toMatchObject({ errorClass });
    expect(mockBatch.create).not.toHaveBeenCalled();
  });

  it('refuses when the image does not know its commit', async () => {
    process.env.SOURCE_COMMIT = 'unknown';
    expect(sourceCommit()).toBeNull();
    await expect(start()).rejects.toMatchObject({ errorClass: 'SourceCommitUnknown' });
    expect(mockBatch.create).not.toHaveBeenCalled();
  });
});

describe('the one sign-off', () => {
  const review = (o = {}) => reviewToolRunBatch({ agentId: AGENT.id, batchId: 'b1', verdict: 'matches', reviewer: 'Kes@example.com', ...o });

  it('an approver signs the whole batch once', async () => {
    mockBatch.findOne.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ review_verdict: 'matches', reviewed_by: 'Kes@example.com', reviewed_at: new Date() }));
    expect((await review()).review).toEqual(expect.objectContaining({ verdict: 'matches', by: 'Kes@example.com' }));
    expect(mockBatch.update).toHaveBeenCalledWith(expect.objectContaining({ reviewed_by: 'Kes@example.com' }), { where: { id: 'b1', review_verdict: null } });
  });

  it('anyone else is refused before the batch is read, including the person who started it', async () => {
    await expect(review({ reviewer: 'builder@example.com' })).rejects.toMatchObject({ errorClass: 'NotApprover' });
    expect(mockBatch.findOne).not.toHaveBeenCalled();
  });

  it.each([
    ['still running', row({ status: 'running' }), {}, 'BatchNotReviewable'],
    ['failed', row({ status: 'failed' }), {}, 'BatchNotReviewable'],
    ['complete but with a failed read', row({ report: { failed_reads: ['One'] } }), {}, 'BatchNotReviewable'],
    ['does not match, with no reason', row(), { verdict: 'does_not_match', note: ' ' }, 'ValidationError'],
    ['already signed by someone else', row({ review_verdict: 'matches', reviewed_by: 'ali@example.com', reviewed_at: new Date() }), {}, 'AlreadyReviewed'],
  ])('refuses: %s', async (_l, batch, input, errorClass) => {
    mockBatch.findOne.mockResolvedValue(batch);
    await expect(review(input)).rejects.toMatchObject({ errorClass });
    expect(mockBatch.update).not.toHaveBeenCalled();
  });

  it('a batch with a failed read can still be signed as NOT matching', async () => {
    mockBatch.findOne.mockResolvedValue(row({ report: { failed_reads: ['One'] } }));
    await review({ verdict: 'does_not_match', note: 'One was not read' });
    expect(mockBatch.update).toHaveBeenCalledTimes(1);
  });

  it('the same sign-off again changes nothing; losing a race to another approver is refused', async () => {
    mockBatch.findOne.mockResolvedValue(row({ review_verdict: 'matches', reviewed_by: 'Kes@example.com', reviewed_at: new Date() }));
    await review();
    expect(mockBatch.update).not.toHaveBeenCalled();
    mockBatch.update.mockResolvedValue([0]);
    mockBatch.findOne.mockReset();
    mockBatch.findOne.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ review_verdict: 'matches', reviewed_by: 'ali@example.com', reviewed_at: new Date() }));
    await expect(review()).rejects.toMatchObject({ errorClass: 'AlreadyReviewed' });
  });
});

describe('reading batches', () => {
  it('lists without reports, opens one with its report, and only on its own agent', async () => {
    mockBatch.findAll.mockResolvedValue([row()]);
    expect((await listToolRunBatches(AGENT.id, TOOL, 'kes@example.com'))[0]).toEqual(expect.objectContaining({ can_sign_off: true, runs_done: 2 }));
    expect(mockBatch.findAll).toHaveBeenCalledWith(expect.objectContaining({ attributes: { exclude: ['report'] }, limit: 10 }));
    mockBatch.findOne.mockResolvedValueOnce(row());
    expect((await getToolRunBatch(AGENT.id, 'b1')).report).toEqual({ failed_reads: [] });
    mockBatch.findOne.mockResolvedValueOnce(null);
    await expect(getToolRunBatch('other', 'b1')).rejects.toMatchObject({ errorClass: 'BatchNotFound' });
    expect(mockBatch.findOne).toHaveBeenLastCalledWith({ where: { id: 'b1', agent_id: 'other' } });
  });
});

it('only the read-only timer tool can be batched, and it is one of the agent\'s own tools', () => {
  // The ruling is for read-only tools. Adding one here is a decision, not a convenience.
  expect(Object.keys(BATCH_TASKS)).toEqual([TOOL]);
  expect(domainAgentToolNames('PlatformDomainAgent')).toContain(TOOL);
});
