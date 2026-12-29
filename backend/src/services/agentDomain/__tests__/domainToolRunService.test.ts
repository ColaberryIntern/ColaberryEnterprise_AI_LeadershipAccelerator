/** Run a domain agent's tool and record WHO ran it, a person or a machine (CC-20261203-q7dn). */
const mockFindByPk = jest.fn();
jest.mock('../../../models/AiAgent', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockFindByPk(...a) } }));
const mockCreate = jest.fn();
const mockFindAll = jest.fn();
const mockFindOne = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../../../models/AgentDomainToolRun', () => ({
  __esModule: true,
  default: {
    create: (...a: unknown[]) => mockCreate(...a), findAll: (...a: unknown[]) => mockFindAll(...a),
    findOne: (...a: unknown[]) => mockFindOne(...a), update: (...a: unknown[]) => mockUpdate(...a),
  },
}));
const mockTool = jest.fn();
jest.mock('../scaffold/read_curriculum_health_snapshots/read_curriculum_health_snapshots.handler', () => ({
  readCurriculumHealthSnapshots: (...a: unknown[]) => mockTool(...a),
}));

const mockTimerTool = jest.fn();
jest.mock('../scaffold/read_timer_registry_entry/read_timer_registry_entry.handler', () => ({
  readTimerRegistryEntry: (...a: unknown[]) => mockTimerTool(...a),
}));

import {
  DOMAIN_TOOL_EXECUTORS, domainToolsFor, isRunApprover, listDomainToolRuns, machineRunner, reviewDomainToolRun, runDomainTool, runnerLabel,
} from '../domainToolRunService';
import { allDomainAgentToolNames } from '../domainAgentTools';

const AGENT = '6283ca70-bb55-40d3-847e-cb164ee03157';
const TOOL = 'read_curriculum_health_snapshots';
const agent = (o: Record<string, unknown> = {}) => ({ id: AGENT, agent_name: 'PlatformDomainAgent', enabled: true, tools_granted: [TOOL], ...o });
const quincy = { kind: 'human' as const, identity: 'builder@example.com' };

// The approver list these tests run under (prod sets TOOL_GRANT_APPROVERS to Ali and Kes).
const ENV_BEFORE = process.env.TOOL_GRANT_APPROVERS;
beforeAll(() => { process.env.TOOL_GRANT_APPROVERS = 'builder@example.com,kes@example.com'; });
afterAll(() => { if (ENV_BEFORE === undefined) delete process.env.TOOL_GRANT_APPROVERS; else process.env.TOOL_GRANT_APPROVERS = ENV_BEFORE; });

beforeEach(() => {
  jest.clearAllMocks();
  mockFindByPk.mockResolvedValue(agent());
  mockTool.mockResolvedValue(JSON.stringify({ status: 'ok', latest: { health_score: 90 } }));
  mockCreate.mockImplementation(async (row: Record<string, unknown>) => ({ id: 'run-1', created_at: new Date('2026-12-03T20:00:00Z'), ...row }));
});

describe('runDomainTool', () => {
  it('happy path, a person: runs the tool and records them as a human', async () => {
    const v = await runDomainTool({ agentId: AGENT, toolName: TOOL, args: { limit: 5 }, runBy: quincy, surface: 'agent_page_run_button' });
    expect(mockTool).toHaveBeenCalledWith({ limit: 5 });
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ run_by_kind: 'human', run_by_identity: 'builder@example.com', ok: true, surface: 'agent_page_run_button' }));
    expect(v.run_by).toEqual({ kind: 'human', identity: 'builder@example.com', label: 'Person: builder@example.com' });
    expect(v.recorded).toBe(true);
  });

  it('a machine run goes through the same path and is recorded as a machine', async () => {
    const v = await runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: machineRunner('PlatformDomainAgent'), surface: 'agent_runtime' });
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ run_by_kind: 'machine', run_by_identity: 'agent_runtime:PlatformDomainAgent' }));
    expect(v.run_by.label).toBe('Machine: agent_runtime:PlatformDomainAgent');
  });

  it.each([
    ['not registered for this agent', agent({ agent_name: 'SalesDomainAgent' }), 'ToolNotRegistered'],
    ['not granted', agent({ tools_granted: [] }), 'ToolNotGranted'],
    ['agent switched off', agent({ enabled: false }), 'AgentDisabled'],
  ])('refuses when %s, before reading or writing anything', async (_label, row, cls) => {
    mockFindByPk.mockResolvedValue(row);
    await expect(runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: quincy, surface: 's' })).rejects.toMatchObject({ errorClass: cls });
    expect(mockTool).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('refuses an unknown agent, a blank runner, and an unknown runner kind', async () => {
    mockFindByPk.mockResolvedValueOnce(null);
    await expect(runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: quincy, surface: 's' })).rejects.toMatchObject({ errorClass: 'AgentNotFound' });
    await expect(runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: { kind: 'human', identity: '  ' }, surface: 's' })).rejects.toMatchObject({ errorClass: 'ValidationError' });
    await expect(runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: { kind: 'robot' as never, identity: 'x' }, surface: 's' })).rejects.toMatchObject({ errorClass: 'ValidationError' });
  });

  it('the tool failing is recorded as ok = false, not thrown', async () => {
    mockTool.mockResolvedValue(JSON.stringify({ error: 'Tool execution failed', message: 'could not be read' }));
    const v = await runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: quincy, surface: 's' });
    expect(v.ok).toBe(false);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it('the run row failing to write still returns the answer, marked not recorded, and is not retried', async () => {
    mockCreate.mockRejectedValue(new Error('relation "agent_domain_tool_runs" does not exist'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const v = await runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: quincy, surface: 's' });
    expect(v).toEqual(expect.objectContaining({ recorded: false, id: null, ok: true }));
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('domain_tool_run_not_recorded');
    warn.mockRestore();
  });
});

describe('runs that belong to a batch (change request 65be66d8)', () => {
  it('carry the batch id, are left out of the run list, and cannot be signed one by one', async () => {
    await runDomainTool({ agentId: AGENT, toolName: TOOL, runBy: machineRunner('PlatformDomainAgent'), surface: 'agent_batch', batchId: 'b1' });
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ batch_id: 'b1', run_by_kind: 'machine' }));
    mockFindAll.mockResolvedValue([]);
    await listDomainToolRuns(AGENT, TOOL);
    expect(mockFindAll).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ batch_id: null }) }));
    mockFindOne.mockResolvedValue({ id: 'run-1', batch_id: 'b1' });
    await expect(reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'matches', reviewer: 'kes@example.com' })).rejects.toMatchObject({ errorClass: 'PartOfBatch' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

describe('domainToolsFor', () => {
  it('says why the button cannot run yet, in plain words', async () => {
    mockFindByPk.mockResolvedValue(agent({ tools_granted: [], enabled: false }));
    const [t] = await domainToolsFor(AGENT);
    expect(t).toEqual(expect.objectContaining({ tool_name: TOOL, runnable: false, granted: false, agent_enabled: false }));
    expect(t.why_not).toMatch(/Not granted yet/);
    mockFindByPk.mockResolvedValue(agent());
    expect((await domainToolsFor(AGENT))[0]).toEqual(expect.objectContaining({ runnable: true, why_not: null }));
  });

  it('lists what each tool needs typed in before it runs (CC-20261210-b9e0)', async () => {
    const tools = await domainToolsFor(AGENT);
    expect(tools.map((t) => [t.tool_name, t.required_inputs])).toEqual([
      ['read_curriculum_health_snapshots', []],
      ['read_timer_registry_entry', ['timer']],
      ['read_timer_run_history', ['timer']],
      ['read_run_failure', ['source', 'failure_id']],
    ]);
  });

  it('passes the typed timer to read_timer_registry_entry and records the run', async () => {
    mockFindByPk.mockResolvedValue(agent({ tools_granted: ['read_timer_registry_entry'] }));
    mockTimerTool.mockResolvedValue(JSON.stringify({ status: 'ok', timer_name: 'WeeklyStrategicBriefing' }));
    const run = await runDomainTool({ agentId: AGENT, toolName: 'read_timer_registry_entry', args: { timer: 'WeeklyStrategicBriefing' }, runBy: quincy, surface: 'agent_page_run_button' });
    expect(mockTimerTool).toHaveBeenCalledWith({ timer: 'WeeklyStrategicBriefing' });
    expect(run).toEqual(expect.objectContaining({ ok: true, tool_name: 'read_timer_registry_entry', result: { status: 'ok', timer_name: 'WeeklyStrategicBriefing' } }));
  });

  it('tells the caller whether THEY can sign off, and who can', async () => {
    const [mine] = await domainToolsFor(AGENT, 'KES@example.com');
    expect(mine).toEqual(expect.objectContaining({ can_sign_off: true, sign_off_by: ['builder@example.com', 'kes@example.com'] }));
    const [theirs] = await domainToolsFor(AGENT, 'quincy@example.com');
    expect(theirs.can_sign_off).toBe(false);
    expect((await domainToolsFor(AGENT))[0].can_sign_off).toBe(false);
  });

  it('an agent with no built tools lists none', async () => {
    mockFindByPk.mockResolvedValue(agent({ agent_name: 'Reese' }));
    expect(await domainToolsFor(AGENT)).toEqual([]);
  });
});

describe('reviewDomainToolRun', () => {
  const run = (o: Record<string, unknown> = {}) => ({ id: 'run-1', tool_name: TOOL, run_by_kind: 'machine', run_by_identity: 'agent_runtime:X', surface: 's', ok: true, duration_ms: 3, review_verdict: null, reviewed_by: null, ...o });

  it('records a person\'s verdict on a run, conditionally on it being unreviewed', async () => {
    mockFindOne.mockResolvedValueOnce(run()).mockResolvedValueOnce(run({ review_verdict: 'matches', reviewed_by: 'builder@example.com', reviewed_at: new Date() }));
    mockUpdate.mockResolvedValue([1]);
    const v = await reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'matches', reviewer: 'builder@example.com' });
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ review_verdict: 'matches', reviewed_by: 'builder@example.com' }), { where: { id: 'run-1', review_verdict: null } });
    expect(v.review).toEqual(expect.objectContaining({ verdict: 'matches', by: 'builder@example.com' }));
  });

  it('idempotent: the same verdict from the same person again changes nothing', async () => {
    mockFindOne.mockResolvedValue(run({ review_verdict: 'matches', reviewed_by: 'builder@example.com', reviewed_at: new Date() }));
    await reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'matches', reviewer: 'builder@example.com' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('a different verdict, or losing a race to another reviewer, is refused rather than overwriting', async () => {
    mockFindOne.mockResolvedValue(run({ review_verdict: 'matches', reviewed_by: 'kes@example.com', reviewed_at: new Date() }));
    await expect(reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'does_not_match', reviewer: 'builder@example.com' })).rejects.toMatchObject({ errorClass: 'AlreadyReviewed' });
    mockFindOne.mockReset();
    mockFindOne.mockResolvedValueOnce(run()).mockResolvedValueOnce(run({ review_verdict: 'matches', reviewed_by: 'kes@example.com', reviewed_at: new Date() }));
    mockUpdate.mockResolvedValue([0]);
    await expect(reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'does_not_match', reviewer: 'builder@example.com' })).rejects.toMatchObject({ errorClass: 'AlreadyReviewed' });
  });

  it('only an approver can sign off: anyone else is refused before the run is read or written', async () => {
    await expect(reviewDomainToolRun({ agentId: AGENT, runId: 'run-1', verdict: 'matches', reviewer: 'quincy@example.com' }))
      .rejects.toMatchObject({ errorClass: 'NotApprover', message: 'Only builder@example.com or kes@example.com can sign off a run.' });
    expect(mockFindOne).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('a run on another agent is not found', async () => {
    mockFindOne.mockResolvedValue(null);
    await expect(reviewDomainToolRun({ agentId: AGENT, runId: 'run-x', verdict: 'matches', reviewer: 'kes@example.com' })).rejects.toMatchObject({ errorClass: 'RunNotFound' });
  });
});

describe('isRunApprover', () => {
  it('matches the approver list case-insensitively, never a blank, and falls back to Ali when unset', () => {
    const env = { TOOL_GRANT_APPROVERS: 'ali@colaberry.com, kes@colaberry.com' } as NodeJS.ProcessEnv;
    expect(isRunApprover(' Kes@Colaberry.com ', env)).toBe(true);
    expect(isRunApprover('quincy@colaberry.com', env)).toBe(false);
    expect(isRunApprover('', env)).toBe(false);
    expect(isRunApprover(null, env)).toBe(false);
    expect(isRunApprover('ali@colaberry.com', {} as NodeJS.ProcessEnv)).toBe(true);
    expect(isRunApprover('kes@colaberry.com', {} as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('contract', () => {
  it('every tool on a domain agent\'s list has an executor', () => {
    for (const name of allDomainAgentToolNames()) expect(typeof DOMAIN_TOOL_EXECUTORS[name]).toBe('function');
  });
  it('lists newest first, clamped to 100', async () => {
    mockFindAll.mockResolvedValue([]);
    await listDomainToolRuns(AGENT, TOOL, 5000);
    expect(mockFindAll).toHaveBeenCalledWith(expect.objectContaining({ order: [['created_at', 'DESC']], limit: 100 }));
  });
  it('labels', () => {
    expect(runnerLabel('human', 'a@b.c')).toBe('Person: a@b.c');
    expect(runnerLabel('machine', 'agent_runtime:X')).toBe('Machine: agent_runtime:X');
  });
});
