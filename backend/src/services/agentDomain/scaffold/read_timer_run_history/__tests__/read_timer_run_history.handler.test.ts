/**
 * read_timer_run_history's reads and failure paths (CC-20261221-wbaz). The verdict logic is pinned in
 * judgeRunHistory.test.ts; these pin what is read, inside what, and what happens when reading fails.
 */
const mockAgentFindAll = jest.fn();
const mockCronFindAll = jest.fn();
const mockActFindAll = jest.fn();
jest.mock('../../../../../models/AiAgent', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockAgentFindAll(...a) } }));
jest.mock('../../../../../models/CronScheduleConfig', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockCronFindAll(...a) } }));
jest.mock('../../../../../models/AiAgentActivityLog', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockActFindAll(...a) } }));
const FAKE_T = { id: 'read-only-transaction' };
const mockInReadOnly = jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(FAKE_T));
jest.mock('../../../readOnlyReads', () => ({ inReadOnlyTransaction: (fn: (t: unknown) => Promise<unknown>) => mockInReadOnly(fn) }));
const mockRecorded: Array<{ agentName: string; toolName: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { agentName: string; toolName: string }, run: () => Promise<unknown>) => { mockRecorded.push(ctx); return run(); },
}));

import { Op } from 'sequelize';
import { readTimerRunHistory } from '../read_timer_run_history.handler';
import { readTimerRunHistorySchema, TOOL_NAME } from '../read_timer_run_history.schema';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from '../../../domainAgentTools';
import { DOMAIN_TOOL_EXECUTORS } from '../../../domainToolRunService';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';

const NOW = new Date('2026-12-18T02:40:00.000Z');
const regRow = { id: 'a-1', agent_name: 'AICOOStrategicCycle', schedule: '*/30 * * * *', enabled: true, status: 'idle', trigger_type: 'cron',
  last_run_at: '2026-12-18T02:30:02.421Z', run_count: 6661, error_count: 0, created_at: '2026-08-01T00:00:00.000Z' };
const parse = (s: string) => JSON.parse(s);

beforeEach(() => {
  mockAgentFindAll.mockReset(); mockCronFindAll.mockReset(); mockActFindAll.mockReset(); mockInReadOnly.mockClear(); mockRecorded.length = 0;
  mockCronFindAll.mockResolvedValue([{ id: 'c-1', agent_name: 'AICOOStrategicCycle', active_schedule: '0,30 * * * *', enabled: true }]);
  mockActFindAll.mockResolvedValue([]);
});

describe('read_timer_run_history handler', () => {
  it('happy path: reads all three tables inside the read-only transaction and answers on_time for AICOOStrategicCycle', async () => {
    mockAgentFindAll.mockResolvedValue([regRow]);
    const r = parse(await readTimerRunHistory({ timer: 'AICOOStrategicCycle' }, () => NOW));
    expect(r).toEqual(expect.objectContaining({ status: 'ok', verdict: 'on_time', rule: expect.any(String), thresholds: expect.any(Object) }));
    expect(mockInReadOnly).toHaveBeenCalledTimes(1);
    for (const m of [mockAgentFindAll, mockCronFindAll, mockActFindAll]) {
      expect(m).toHaveBeenCalledWith(expect.objectContaining({ transaction: FAKE_T, raw: true }));
    }
    expect(mockRecorded).toEqual([expect.objectContaining({ agentName: 'PlatformDomainAgent', toolName: TOOL_NAME })]);
  });

  it('reads activity by the registry id, newest first, bounded to 30 days and 50 rows', async () => {
    mockAgentFindAll.mockResolvedValue([regRow]);
    await readTimerRunHistory({ timer: 'AICOOStrategicCycle' }, () => NOW);
    const q = mockActFindAll.mock.calls[0][0];
    expect(q.where.agent_id).toBe('a-1');
    expect(q.limit).toBe(50);
    expect(q.order).toEqual([['created_at', 'DESC']]);
    const since = q.where.created_at[Op.gte] as Date;
    expect(NOW.getTime() - since.getTime()).toBe(30 * 86_400_000);
  });

  it('two registry rows: no activity read (no single id), answer is ambiguous', async () => {
    mockAgentFindAll.mockResolvedValue([regRow, { ...regRow, id: 'a-2' }]);
    const r = parse(await readTimerRunHistory({ timer: 'AICOOStrategicCycle' }, () => NOW));
    expect(r.status).toBe('ambiguous');
    expect(mockActFindAll).not.toHaveBeenCalled();
  });

  it.each([[undefined], [''], ['x'.repeat(101)], ["x'; DROP TABLE ai_agents;--"], [7]])('bad timer %p: invalid_input, nothing read', async (timer) => {
    const r = parse(await readTimerRunHistory({ timer }, () => NOW));
    expect(r.error).toBe('invalid_input');
    expect(mockInReadOnly).not.toHaveBeenCalled();
    expect(mockAgentFindAll).not.toHaveBeenCalled();
  });

  it('failure path: a statement timeout or lost database is an error payload, never a throw, logged with its class', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    class SequelizeDatabaseError extends Error {}
    mockAgentFindAll.mockRejectedValue(new SequelizeDatabaseError('canceling statement due to statement timeout'));
    const r = parse(await readTimerRunHistory({ timer: 'AICOOStrategicCycle' }, () => NOW));
    expect(r).toEqual({ error: 'Tool execution failed', message: expect.stringContaining('could not be read') });
    expect(warn.mock.calls[0][0]).toContain('SequelizeDatabaseError');
    warn.mockRestore();
  });
});

describe('registration', () => {
  it('is on Ellis\'s compiled list, has an executor and a capability entry, and needs a timer typed in', () => {
    expect(domainAgentToolNames('PlatformDomainAgent')).toContain(TOOL_NAME);
    expect(DOMAIN_AGENT_TOOLS.PlatformDomainAgent).toContain(readTimerRunHistorySchema);
    expect(typeof DOMAIN_TOOL_EXECUTORS[TOOL_NAME]).toBe('function');
    expect(TOOL_CAPABILITIES[TOOL_NAME]).toEqual(expect.objectContaining({ produces: [] }));
    expect(readTimerRunHistorySchema.type === 'function' && readTimerRunHistorySchema.function.parameters?.required).toEqual(['timer']);
  });
});
