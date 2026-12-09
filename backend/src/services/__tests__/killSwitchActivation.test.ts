/**
 * activateKillSwitch: no step can hold back another, and the answer says what was not confirmed.
 * Real SQL, locks and a full pool are covered by killSwitchActivation.integration.test.ts.
 */
const m = { transaction: jest.fn(), query: jest.fn(), findOne: jest.fn(), create: jest.fn(), update: jest.fn(), ledger: jest.fn(), event: jest.fn() };

jest.mock('../../config/database', () => ({ sequelize: { transaction: (...a: unknown[]) => m.transaction(...a), query: (...a: unknown[]) => m.query(...a) } }));
jest.mock('../../models/SystemSetting', () => ({ __esModule: true, default: { findOne: (...a: unknown[]) => m.findOne(...a), create: (...a: unknown[]) => m.create(...a) } }));
jest.mock('../../models/EventLedger', () => ({ __esModule: true, default: { create: (...a: unknown[]) => m.ledger(...a) } }));
jest.mock('../../models/AiSystemEvent', () => ({ __esModule: true, default: { create: (...a: unknown[]) => m.event(...a) } }));
jest.mock('../../models/AiAgent', () => ({ __esModule: true, default: {} }));
jest.mock('../aiEventService', () => ({ logAiEvent: jest.fn() }));
jest.mock('../settingsService', () => ({ getSetting: jest.fn(), setSetting: jest.fn() }));

import { activateKillSwitch, killSwitchResponse, KillSwitchActivation, KILL_SWITCH_LIMITS } from '../killSwitchActivation';
import { OUTBOUND_AGENT_CATEGORIES } from '../launchSafety';

const LIMITS = { lockMs: 10, statementMs: 20, deadlineMs: 60 };
const forever = () => new Promise<never>(() => undefined);
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const activate = () => activateKillSwitch('test', 'a', LIMITS);
const queries = () => m.query.mock.calls.map(([sql]) => String(sql));
const ledgerOf = (type: string) => m.ledger.mock.calls.map(([row]) => row).find((row) => row.event_type === type);
let stored: unknown;
let err: jest.SpyInstance;

/** Queries succeed, except that a query touching `table` does `what`. */
const onUpdate = (table: string, what: () => Promise<unknown>) => m.query.mockImplementation(async (sql: string) => {
  if (sql.includes(`UPDATE ${table}`)) return what();
  return [[], { rowCount: sql.includes('campaigns') ? 3 : 2 }];
});

beforeEach(() => {
  jest.resetAllMocks();
  err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  stored = false;
  m.transaction.mockImplementation(async (work: (t: unknown) => Promise<unknown>) => work({ tx: true }));
  onUpdate('nothing', forever);
  m.update.mockImplementation(async (v: { value: unknown }) => { stored = v.value; });
  m.findOne.mockImplementation(async () => ({ value: stored, update: (...a: unknown[]) => m.update(...a) }));
  m.ledger.mockResolvedValue({});
  m.event.mockResolvedValue({});
});
afterEach(() => err.mockRestore());

describe('activateKillSwitch', () => {
  it('does every step and records the flag change and the event', async () => {
    expect(await activate()).toEqual({ active: true, campaigns_paused: 3, agents_disabled: 2, failed_steps: [] });
    expect(ledgerOf('setting_changed')).toMatchObject({ entity_id: 'system_kill_switch', payload: { old_value: false, new_value: true } });
    expect(m.event.mock.calls[0][0]).toMatchObject({ event_type: 'CRITICAL_SYSTEM_EVENT', details: { reason: 'test', activated_by: 'a', active: true, failed_steps: [] } });
  });

  // Stop guard R2 (trace 2.1, D21): the snapshot of WHICH campaigns were paused.
  it('records a snapshot of the paused campaigns in the SAME transaction as the pause, keyed by the activation id', async () => {
    m.query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE campaigns')) return [[{ id: 'c-1', updated_at: new Date('2026-12-08T10:00:00.000Z') }], { rowCount: 1 }];
      return [[], { rowCount: 2 }];
    });
    expect(await activate()).toMatchObject({ campaigns_paused: 1, failed_steps: [] });
    const [pauseSql, pauseOpts] = m.query.mock.calls.find(([s]) => String(s).includes('UPDATE campaigns'))!;
    expect(pauseSql).toContain('RETURNING id, updated_at');
    const snapCall = m.ledger.mock.calls.find(([row]) => row.event_type === 'kill_switch_campaign_snapshot')!;
    expect(snapCall[0].payload.campaigns).toEqual([{ id: 'c-1', updated_at: '2026-12-08T10:00:00.000Z' }]);
    expect(snapCall[1].transaction).toBe(pauseOpts.transaction); // one transaction (mock passes the same object)
    const aid = snapCall[0].entity_id;
    expect(aid).toMatch(/^[0-9a-f-]{36}$/);
    expect(snapCall[0].payload.activation_id).toBe(aid);
    expect(m.event.mock.calls[0][0].details.activation_id).toBe(aid);
  });

  it('a snapshot that cannot be written fails pause_campaigns as a whole (no pause without a record)', async () => {
    const outcomes: string[] = [];
    m.transaction.mockImplementation(async (work: (t: unknown) => Promise<unknown>) => {
      try { const v = await work({ tx: true }); outcomes.push('commit'); return v; } catch (e) { outcomes.push('rollback'); throw e; }
    });
    m.ledger.mockImplementation(async (row: { event_type: string }) => {
      if (row.event_type === 'kill_switch_campaign_snapshot') throw new Error('ledger locked');
      return {};
    });
    expect(await activate()).toMatchObject({ campaigns_paused: 0, failed_steps: ['pause_campaigns'] });
    expect(outcomes).toContain('rollback');
  });

  it('creates the flag when it has no row', async () => {
    m.findOne.mockResolvedValueOnce(null).mockResolvedValue({ value: true });
    expect((await activate()).active).toBe(true);
    expect(m.create.mock.calls[0][0]).toMatchObject({ key: 'system_kill_switch', value: true });
    expect(ledgerOf('setting_created')).toBeDefined();
  });

  it('gives all 6 transactions database time limits, and passes the transaction to every call', async () => {
    await activate();
    expect(m.transaction).toHaveBeenCalledTimes(6);
    expect(queries().filter((s) => s === 'SET LOCAL lock_timeout = 10; SET LOCAL statement_timeout = 20')).toHaveLength(6);
    for (const f of [m.query, m.findOne, m.update, m.ledger, m.event]) {
      for (const call of f.mock.calls) expect((call[call.length - 1] as { transaction?: unknown }).transaction).toEqual({ tx: true });
    }
  });

  it('passes the unchanged category list to IN, never ANY', async () => {
    await activate();
    const [sql, opts] = m.query.mock.calls.find(([s]) => String(s).includes('ai_agents'))!;
    expect(sql).toContain('category IN (:categories)');
    expect(sql).not.toContain('ANY(');
    expect(opts.replacements.categories).toBe(OUTBOUND_AGENT_CATEGORIES);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['fails', async () => { throw new Error('secret-detail from the database'); }],
    ['hangs', forever],
  ])('one update that %s does not stop the others, and its raw error is not exposed', async (_n, what) => {
    onUpdate('campaigns', what);
    const a = await activate();
    expect(a).toEqual({ active: true, campaigns_paused: 0, agents_disabled: 2, failed_steps: ['pause_campaigns'] });
    onUpdate('ai_agents', what);
    expect(await activate()).toEqual({ active: true, campaigns_paused: 3, agents_disabled: 0, failed_steps: ['disable_agents'] });
    expect(m.event.mock.calls[0][0].details.failed_steps).toEqual(['pause_campaigns']);
    expect(JSON.stringify([err.mock.calls, m.event.mock.calls, a])).not.toContain('secret-detail');
    expect(err.mock.calls.flat().join('\n')).toContain('"step":"disable_agents"');
  });

  it('a flag write that hangs: the rest still happens, no flag change is recorded, and a hang is a TimeoutError', async () => {
    m.update.mockImplementation(forever);
    expect(await activate()).toEqual({ active: false, campaigns_paused: 3, agents_disabled: 2, failed_steps: ['set_flag'] });
    expect(ledgerOf('setting_changed')).toBeUndefined();
    expect(ledgerOf('setting_created')).toBeUndefined();
    expect(err.mock.calls.flat().join('\n')).toContain('"step":"set_flag","error_class":"TimeoutError"');
  });

  it.each<[string, () => Promise<unknown>]>([['fails', async () => { throw new Error('db'); }], ['hangs', forever]])(
    'a read-back that %s is unknown, never on', async (_n, what) => {
      m.findOne.mockImplementationOnce(async () => ({ value: false, update: m.update })).mockImplementation(what);
      expect(await activate()).toEqual({ active: null, campaigns_paused: 3, agents_disabled: 2, failed_steps: [] });
    });

  it.each<[string, () => Promise<unknown>]>([['fail', async () => { throw new Error('db'); }], ['hang', forever]])(
    'records that %s are reported, and everything is still stopped', async (_n, what) => {
      // The snapshot is part of the pause (D21), so only the record steps' ledger write fails here.
      m.ledger.mockImplementation(async (row: { event_type: string }) => (row.event_type === 'kill_switch_campaign_snapshot' ? {} : what()));
      m.event.mockImplementation(what);
      const r = await activate();
      expect(r).toMatchObject({ active: true, campaigns_paused: 3, agents_disabled: 2 });
      expect([...r.failed_steps].sort()).toEqual(['record_event', 'record_flag_change']);
    });

  it('a connection that arrives after the deadline does no work', async () => {
    m.transaction.mockImplementation(async (work: (t: unknown) => Promise<unknown>) => { await pause(LIMITS.deadlineMs * 2); return work({ tx: true }); });
    expect((await activate()).active).toBeNull();
    await pause(LIMITS.deadlineMs * 3);
    for (const f of [m.query, m.findOne, m.update, m.ledger, m.event]) expect(f).not.toHaveBeenCalled();
  });

  it('work that finishes after the deadline is rolled back, not committed', async () => {
    const outcomes: string[] = [];
    m.transaction.mockImplementation(async (work: (t: unknown) => Promise<unknown>) => {
      try { const v = await work({ tx: true }); outcomes.push('commit'); return v; } catch (e) { outcomes.push('rollback'); throw e; }
    });
    onUpdate('campaigns', async () => { await pause(LIMITS.deadlineMs * 2); return [[], { rowCount: 3 }]; });
    expect((await activate()).failed_steps).toEqual(['pause_campaigns']);
    await pause(LIMITS.deadlineMs * 3);
    expect(outcomes.filter((o) => o === 'rollback')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'commit')).toHaveLength(5);
  });

  it('everything hanging still returns an answer', async () => {
    m.transaction.mockImplementation(forever);
    expect(await activate()).toEqual({
      active: null, campaigns_paused: 0, agents_disabled: 0, failed_steps: ['set_flag', 'pause_campaigns', 'disable_agents', 'record_event'],
    });
  });

  it('real limits: Postgres cancels first, and the worst case is under 30 seconds', () => {
    expect(KILL_SWITCH_LIMITS.lockMs).toBeLessThan(KILL_SWITCH_LIMITS.statementMs);
    expect(KILL_SWITCH_LIMITS.statementMs).toBeLessThan(KILL_SWITCH_LIMITS.deadlineMs);
    expect(KILL_SWITCH_LIMITS.deadlineMs * 3).toBeLessThan(30_000);
  });
});

describe('killSwitchResponse', () => {
  const r = (over: Partial<KillSwitchActivation> = {}): KillSwitchActivation => ({ active: true, campaigns_paused: 1, agents_disabled: 1, failed_steps: [], ...over });

  it.each<[string, Partial<KillSwitchActivation>, number]>([
    ['all done', {}, 200],
    ['only the records failed', { failed_steps: ['record_flag_change', 'record_event'] }, 200],
    ['flag write not confirmed, but it reads as on', { failed_steps: ['set_flag'] }, 200],
    ['campaigns not confirmed', { failed_steps: ['pause_campaigns'] }, 500],
    ['agents not confirmed', { failed_steps: ['disable_agents'] }, 500],
    ['flag off', { active: false, failed_steps: ['set_flag'] }, 500],
    ['flag off although nothing failed', { active: false }, 500],
    ['flag unreadable', { active: null }, 500],
  ])('%s -> %s', (_n, over, status) => {
    const out = killSwitchResponse(r(over));
    expect(out.status).toBe(status);
    expect(out.body).toMatchObject({ success: status === 200, ...r(over) });
    expect(Boolean(out.body.error)).toBe(status === 500);
  });

  it('a partial activation says the flag is on and names the step', () => {
    const { error } = killSwitchResponse(r({ failed_steps: ['disable_agents'] })).body;
    expect(error).toContain('The flag is ON');
    expect(error).toContain('disable_agents');
  });
});
