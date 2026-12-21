/**
 * read_timer_registry_entry (CC-20261210-b9e0). The approved bar: "on 10 hand-checked timers, 10 of
 * 10 returned records match the hand-checked registry and override values, with 0 writes".
 * The production check of that bar is a separate read-only script; these pin the logic.
 */
const mockAgentFindAll = jest.fn();
const mockCronFindAll = jest.fn();
jest.mock('../../../../../models/AiAgent', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockAgentFindAll(...a) } }));
jest.mock('../../../../../models/CronScheduleConfig', () => ({
  __esModule: true,
  default: { findAll: (...a: unknown[]) => mockCronFindAll(...a) },
}));
const mockRecorded: Array<{ agentName: string; toolName: string; surface: string }> = [];
jest.mock('../../../../agents/tools/toolInvocationRecorder', () => ({
  withToolRecording: (ctx: { agentName: string; toolName: string; surface: string }, run: () => Promise<unknown>) => { mockRecorded.push(ctx); return run(); },
}));

import * as fs from 'fs';
import * as path from 'path';
import { Op } from 'sequelize';
import {
  buildRecord, readTimerRegistryEntry, resolveTimer, type OverrideRow, type RegistryRow, type TimerRecord,
} from '../read_timer_registry_entry.handler';
import { readTimerRegistryEntrySchema, TOOL_NAME } from '../read_timer_registry_entry.schema';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from '../../../domainAgentTools';
import { TOOL_CAPABILITIES } from '../../../../reese/agentToolCapabilities';

const NOW = new Date('2026-12-10T18:00:00.000Z');
const reg = (over: Partial<RegistryRow> = {}): RegistryRow =>
  ({ id: 'a-1', agent_name: 'WeeklyStrategicBriefing', schedule: '45 6 * * 1', enabled: true, trigger_type: 'cron', ...over });
const ovr = (over: Partial<OverrideRow> = {}): OverrideRow =>
  ({ id: 'c-1', agent_name: 'WeeklyStrategicBriefing', active_schedule: '45 7 * * 1', enabled: true, ...over });
const ok = (r: ReturnType<typeof buildRecord>): TimerRecord => { expect(r).toHaveProperty('status', 'ok'); return r as TimerRecord; };

beforeEach(() => {
  mockAgentFindAll.mockReset(); mockCronFindAll.mockReset(); mockRecorded.length = 0;
  mockCronFindAll.mockResolvedValue([]);
});

describe('buildRecord (pure)', () => {
  it('happy path: WeeklyStrategicBriefing, both rows, schedules differ (07:45 override, 06:45 registry)', () => {
    expect(buildRecord('WeeklyStrategicBriefing', [reg()], ovr(), NOW)).toEqual({
      status: 'ok',
      checked_at: NOW.toISOString(),
      timer_name: 'WeeklyStrategicBriefing',
      agent_name: 'WeeklyStrategicBriefing',
      registry_schedule: '45 6 * * 1',
      enabled: true,
      trigger_type: 'cron',
      override_schedule: '45 7 * * 1',
      override_enabled: true,
      override_filed_as: null,
      schedules_differ: true,
      read_rows: { ai_agents_id: 'a-1', cron_schedule_configs_id: 'c-1' },
      note: null,
      judgment: expect.stringContaining('person'),
    });
  });

  it('no override row: override_schedule is the word "none", override_enabled null, nothing differs', () => {
    const r = ok(buildRecord('DaraPresenceHeartbeat', [reg({ agent_name: 'DaraPresenceHeartbeat', schedule: '*/1 * * * *' })], null, NOW));
    expect(r.override_schedule).toBe('none');
    expect(r.override_enabled).toBeNull();
    expect(r.schedules_differ).toBe(false);
    expect(r.read_rows).toEqual({ ai_agents_id: 'a-1', cron_schedule_configs_id: null });
    expect(r.note).toMatch(/no override row/);
  });

  it('same schedule in both rows does not differ', () => {
    expect(ok(buildRecord('X', [reg({ schedule: '0 7 * * *' })], ovr({ active_schedule: '0 7 * * *' }), NOW)).schedules_differ).toBe(false);
  });

  it('switched-off override is returned as stored, and the note says the scheduler does not run it', () => {
    const r = ok(buildRecord('ApolloWeeklyEnrollmentAgent', [reg()], ovr({ enabled: false, active_schedule: '0 14 * * 1-5' }), NOW));
    expect(r.override_enabled).toBe(false);
    expect(r.override_schedule).toBe('0 14 * * 1-5');
    expect(r.note).toMatch(/switched off/);
  });

  it('override only (the short scheduler name): agent_name null, no registry fields, and says why', () => {
    const r = ok(buildRecord('AdmissionsAssistant', [], ovr({ agent_name: 'AdmissionsAssistant', active_schedule: '4,14,24,34,44,54 * * * *' }), NOW));
    expect(r).toEqual(expect.objectContaining({ agent_name: null, registry_schedule: null, enabled: null, trigger_type: null, schedules_differ: false }));
    expect(r.read_rows.ai_agents_id).toBeNull();
    expect(r.note).toMatch(/no registry row/);
  });

  it('boundary: a blank registry schedule (on_demand agents) reads as null, not ""', () => {
    const r = ok(buildRecord('Dara', [reg({ schedule: '', trigger_type: 'event_driven' })], null, NOW));
    expect(r.registry_schedule).toBeNull();
    expect(r.trigger_type).toBe('event_driven');
    expect(r.note).toMatch(/no schedule/);
  });

  it('boundary: neither row is not_found, with suggestions capped at 5', () => {
    const r = buildRecord('weeklystrategicbriefing', [], null, NOW, ['A', 'B', 'C', 'D', 'E', 'F']);
    expect(r).toEqual(expect.objectContaining({ status: 'not_found', timer_name: 'weeklystrategicbriefing', did_you_mean: ['A', 'B', 'C', 'D', 'E'] }));
  });

  it('two registry rows with one name is ambiguous, never one picked silently', () => {
    expect(buildRecord('Dup', [reg({ id: 'a-1' }), reg({ id: 'a-2' })], null, NOW))
      .toEqual(expect.objectContaining({ status: 'ambiguous', ai_agents_ids: ['a-1', 'a-2'] }));
  });
});

describe('resolveTimer', () => {
  it.each([
    ['WeeklyStrategicBriefing', 'WeeklyStrategicBriefing'], ['  DaraPresenceHeartbeat  ', 'DaraPresenceHeartbeat'], ['a_b.c-d', 'a_b.c-d'],
  ])('%p -> %p', (raw, timer) => { expect(resolveTimer(raw)).toEqual({ timer }); });

  it.each([
    [undefined, 'required'], [null, 'required'], ['', 'required'], ['   ', 'required'], [42, 'required'],
    ['x'.repeat(101), 'at most 100'], ["x'; DROP TABLE ai_agents;--", 'only letters'], ['a b', 'only letters'], ['%', 'only letters'],
  ])('%p is refused', (raw, why) => { expect((resolveTimer(raw) as { error: string }).error).toContain(why); });

  it('boundary: exactly 100 characters is accepted', () => { expect(resolveTimer('x'.repeat(100))).toEqual({ timer: 'x'.repeat(100) }); });
});

describe('readTimerRegistryEntry (the tool)', () => {
  it('reads each table once by the timer\'s names, read only, recorded against PlatformDomainAgent', async () => {
    mockAgentFindAll.mockResolvedValue([reg()]);
    mockCronFindAll.mockResolvedValue([ovr()]);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'WeeklyStrategicBriefing' }, () => NOW));
    expect(out).toEqual(expect.objectContaining({ status: 'ok', registry_schedule: '45 6 * * 1', override_schedule: '45 7 * * 1', override_filed_as: null }));
    // Not in the name map, so it is looked up under exactly one name.
    expect(mockAgentFindAll).toHaveBeenCalledTimes(1);
    expect(mockAgentFindAll).toHaveBeenCalledWith(expect.objectContaining({ where: { agent_name: { [Op.in]: ['WeeklyStrategicBriefing'] } }, raw: true }));
    expect(mockCronFindAll).toHaveBeenCalledTimes(1);
    expect(mockCronFindAll).toHaveBeenCalledWith(expect.objectContaining({ where: { agent_name: { [Op.in]: ['WeeklyStrategicBriefing'] } }, raw: true }));
    expect(mockRecorded).toEqual([{ agentName: 'PlatformDomainAgent', toolName: TOOL_NAME, surface: 'agent_domain_tool' }]);
  });

  it('a registry name pairs with the override filed under the scheduler\'s name (BC 10598552130)', async () => {
    mockAgentFindAll.mockResolvedValue([reg({ id: 'a-9', agent_name: 'AdmissionsAssistantAgent', schedule: '*/10 * * * *' })]);
    mockCronFindAll.mockResolvedValue([ovr({ id: 'c-9', agent_name: 'AdmissionsAssistant', active_schedule: '4,14,24,34,44,54 * * * *' })]);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'AdmissionsAssistantAgent' }, () => NOW));
    expect(mockCronFindAll).toHaveBeenCalledWith(expect.objectContaining({ where: { agent_name: { [Op.in]: ['AdmissionsAssistantAgent', 'AdmissionsAssistant'] } } }));
    expect(out).toEqual(expect.objectContaining({
      agent_name: 'AdmissionsAssistantAgent', registry_schedule: '*/10 * * * *', override_schedule: '4,14,24,34,44,54 * * * *',
      override_filed_as: 'AdmissionsAssistant', schedules_differ: true, read_rows: { ai_agents_id: 'a-9', cron_schedule_configs_id: 'c-9' },
    }));
    expect(out.note).toMatch(/scheduler's name AdmissionsAssistant/);
  });

  it('the scheduler\'s name finds the same timer, registry row included', async () => {
    mockAgentFindAll.mockResolvedValue([reg({ id: 'a-9', agent_name: 'AdmissionsAssistantAgent', schedule: '*/10 * * * *' })]);
    mockCronFindAll.mockResolvedValue([ovr({ id: 'c-9', agent_name: 'AdmissionsAssistant', active_schedule: '4,14,24,34,44,54 * * * *' })]);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'AdmissionsAssistant' }, () => NOW));
    expect(out).toEqual(expect.objectContaining({ timer_name: 'AdmissionsAssistant', agent_name: 'AdmissionsAssistantAgent', override_filed_as: 'AdmissionsAssistant' }));
  });

  it('when rows exist under both names, the one under the registry name wins (as on the Operations page)', async () => {
    mockAgentFindAll.mockResolvedValue([reg({ agent_name: 'AdmissionsAssistantAgent' })]);
    mockCronFindAll.mockResolvedValue([
      ovr({ id: 'c-short', agent_name: 'AdmissionsAssistant', active_schedule: '4 * * * *' }),
      ovr({ id: 'c-long', agent_name: 'AdmissionsAssistantAgent', active_schedule: '9 * * * *' }),
    ]);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'AdmissionsAssistantAgent' }, () => NOW));
    expect(out).toEqual(expect.objectContaining({ override_schedule: '9 * * * *', override_filed_as: null }));
    expect(out.read_rows.cron_schedule_configs_id).toBe('c-long');
  });

  it('bad input reads nothing and says what is wrong', async () => {
    const out = JSON.parse(await readTimerRegistryEntry({}, () => NOW));
    expect(out).toEqual({ error: 'invalid_input', message: expect.stringContaining('required') });
    expect(mockAgentFindAll).not.toHaveBeenCalled();
    expect(mockCronFindAll).not.toHaveBeenCalled();
  });

  it('not found: asks for ignore-case matches with the LIKE wildcard escaped', async () => {
    mockAgentFindAll.mockResolvedValueOnce([]).mockResolvedValueOnce([{ agent_name: 'Weekly_Strategic' }]);
    mockCronFindAll.mockResolvedValueOnce([]).mockResolvedValueOnce([{ agent_name: 'Weekly_Strategic' }]);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'weekly_strategic' }, () => NOW));
    expect(out).toEqual(expect.objectContaining({ status: 'not_found', did_you_mean: ['Weekly_Strategic'] }));
    expect(mockCronFindAll).toHaveBeenCalledWith(expect.objectContaining({ where: { agent_name: { [Op.iLike]: 'weekly\\_strategic' } } }));
  });

  it('failure path: a database error becomes an error payload, never a throw', async () => {
    mockAgentFindAll.mockRejectedValue(new Error('connection terminated'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = JSON.parse(await readTimerRegistryEntry({ timer: 'X' }, () => NOW));
    expect(out).toEqual({ error: 'Tool execution failed', message: expect.stringContaining('could not be read') });
    expect(warn.mock.calls[0][0]).toContain('"error_class":"Error"');
    warn.mockRestore();
  });

  it('idempotent: the same rows give the same answer twice, and the handler has no write call', async () => {
    mockAgentFindAll.mockResolvedValue([reg()]);
    mockCronFindAll.mockResolvedValue([ovr()]);
    const a = await readTimerRegistryEntry({ timer: 'WeeklyStrategicBriefing' }, () => NOW);
    const b = await readTimerRegistryEntry({ timer: 'WeeklyStrategicBriefing' }, () => NOW);
    expect(a).toBe(b);
    const src = fs.readFileSync(path.join(__dirname, '..', 'read_timer_registry_entry.handler.ts'), 'utf8');
    expect(src).not.toMatch(/\.(create|update|destroy|upsert|bulkCreate|save|increment|decrement|query)\(/);
  });
});

describe('registration', () => {
  it('is on PlatformDomainAgent\'s compiled tool list, after the health tool, and only there', () => {
    expect(domainAgentToolNames('PlatformDomainAgent')).toEqual(['read_curriculum_health_snapshots', TOOL_NAME, 'read_timer_run_history', 'read_run_failure']);
    expect(domainAgentToolNames('AdmissionsDomainAgent')).not.toContain(TOOL_NAME);
    expect(DOMAIN_AGENT_TOOLS.PlatformDomainAgent).toContain(readTimerRegistryEntrySchema);
  });

  it('is documented as reading the two tables and producing nothing', () => {
    expect(TOOL_CAPABILITIES[TOOL_NAME]).toEqual({ reads: [expect.stringMatching(/^ai_agents/), expect.stringMatching(/^cron_schedule_configs/)], produces: [] });
  });

  it('is required by platform.scheduler_liveness_watch, so the grant contract can accept it', () => {
    const caps = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'capabilities', 'platform.json'), 'utf8')).capabilities;
    const cap = caps.find((c: { capability_id: string }) => c.capability_id === 'platform.scheduler_liveness_watch');
    expect(cap.required_tools).toContain(TOOL_NAME);
  });

  it('the schema module has no runtime imports, and timer is required', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'read_timer_registry_entry.schema.ts'), 'utf8');
    expect(src.match(/^import (?!type ).*$/gm) ?? []).toEqual([]);
    expect((readTimerRegistryEntrySchema as unknown as { function: { parameters: { required: string[] } } }).function.parameters.required).toEqual(['timer']);
  });
});
