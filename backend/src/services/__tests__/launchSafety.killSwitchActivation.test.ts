/**
 * activateKillSwitch: every step is attempted, and the answer says what did not happen.
 * Postgres itself is covered by launchSafety.killSwitchActivation.integration.test.ts.
 */
const m = { getSetting: jest.fn(), setSetting: jest.fn(), query: jest.fn(), logAiEvent: jest.fn() };

jest.mock('../../models/SystemSetting', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/AiAgent', () => ({ __esModule: true, default: { sequelize: { query: (...a: unknown[]) => m.query(...a) } } }));
jest.mock('../aiEventService', () => ({ logAiEvent: (...a: unknown[]) => m.logAiEvent(...a) }));
jest.mock('../settingsService', () => ({ getSetting: (...a: unknown[]) => m.getSetting(...a), setSetting: (...a: unknown[]) => m.setSetting(...a) }));

import { activateKillSwitch, killSwitchResponse, KillSwitchActivation, OUTBOUND_AGENT_CATEGORIES } from '../launchSafety';

const sqlOf = (part: string) => m.query.mock.calls.find(([sql]) => String(sql).includes(part));
let err: jest.SpyInstance;

beforeEach(() => {
  jest.resetAllMocks();
  err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  m.setSetting.mockResolvedValue(undefined);
  m.getSetting.mockResolvedValue(true);
  m.logAiEvent.mockResolvedValue({});
  m.query.mockImplementation(async (sql: string) => [[], { rowCount: sql.includes('campaigns') ? 3 : 2 }]);
});
afterEach(() => err.mockRestore());

/** Make the query that touches `table` fail. */
const failOn = (table: string) => m.query.mockImplementation(async (sql: string) => {
  if (sql.includes(`UPDATE ${table}`)) throw new Error('secret-detail from the database');
  return [[], { rowCount: 2 }];
});

describe('activateKillSwitch', () => {
  it('sets the flag first, then pauses campaigns and disables agents', async () => {
    expect(await activateKillSwitch('test', 'a@example.com')).toEqual({ active: true, campaigns_paused: 3, agents_disabled: 2, failed_steps: [] });
    expect(m.setSetting).toHaveBeenCalledWith('system_kill_switch', true);
    expect(m.setSetting.mock.invocationCallOrder[0]).toBeLessThan(m.query.mock.invocationCallOrder[0]);
  });

  it('passes the unchanged category list to IN, never ANY', async () => {
    await activateKillSwitch('test', 'a');
    const [sql, opts] = sqlOf('ai_agents')!;
    expect(sql).toContain('category IN (:categories)');
    expect(sql).not.toContain('ANY(');
    expect(opts.replacements.categories).toBe(OUTBOUND_AGENT_CATEGORIES);
  });

  it('a failed campaign pause does not stop the agent step', async () => {
    failOn('campaigns');
    expect(await activateKillSwitch('test', 'a')).toEqual({ active: true, campaigns_paused: 0, agents_disabled: 2, failed_steps: ['pause_campaigns'] });
  });

  it('a failed agent step is reported, and the raw database error is not logged or recorded', async () => {
    failOn('ai_agents');
    const r = await activateKillSwitch('test', 'a');
    expect(r).toMatchObject({ active: true, campaigns_paused: 2, agents_disabled: 0, failed_steps: ['disable_agents'] });
    expect(m.logAiEvent.mock.calls[0][4]).toMatchObject({ failed_steps: ['disable_agents'] });
    expect(JSON.stringify([err.mock.calls, m.logAiEvent.mock.calls, r])).not.toContain('secret-detail');
    expect(err.mock.calls.flat().join('\n')).toContain('"step":"disable_agents"');
  });

  it('the flag written but its history not: the flag counts as on and the other steps still run', async () => {
    m.setSetting.mockRejectedValue(new Error('ledger down'));
    expect(await activateKillSwitch('test', 'a')).toEqual({ active: true, campaigns_paused: 3, agents_disabled: 2, failed_steps: ['record_flag_change'] });
  });

  it('the flag not written: still pauses campaigns and disables agents, and says the flag is off', async () => {
    m.setSetting.mockRejectedValue(new Error('db'));
    m.getSetting.mockResolvedValue(false);
    expect(await activateKillSwitch('test', 'a')).toEqual({ active: false, campaigns_paused: 3, agents_disabled: 2, failed_steps: ['set_flag'] });
  });

  it('an unreadable flag is unknown, never on', async () => {
    m.getSetting.mockRejectedValue(new Error('db'));
    expect((await activateKillSwitch('test', 'a')).active).toBeNull();
  });

  it('a failed event record is reported instead of swallowed', async () => {
    m.logAiEvent.mockRejectedValue(new Error('db'));
    expect((await activateKillSwitch('test', 'a')).failed_steps).toEqual(['record_event']);
  });

  it('everything failing still returns an answer', async () => {
    for (const f of [m.setSetting, m.getSetting, m.query, m.logAiEvent]) f.mockRejectedValue(new Error('db'));
    expect(await activateKillSwitch('test', 'a')).toEqual({
      active: null, campaigns_paused: 0, agents_disabled: 0, failed_steps: ['pause_campaigns', 'disable_agents', 'set_flag', 'record_event'],
    });
  });
});

describe('killSwitchResponse', () => {
  const r = (over: Partial<KillSwitchActivation> = {}): KillSwitchActivation => ({ active: true, campaigns_paused: 1, agents_disabled: 1, failed_steps: [], ...over });

  it.each<[string, Partial<KillSwitchActivation>, number]>([
    ['all done', {}, 200],
    ['only the records failed', { failed_steps: ['record_flag_change', 'record_event'] }, 200],
    ['campaigns not paused', { failed_steps: ['pause_campaigns'] }, 500],
    ['agents not disabled', { failed_steps: ['disable_agents'] }, 500],
    ['flag off', { active: false, failed_steps: ['set_flag'] }, 500],
    ['flag off although nothing threw', { active: false }, 500],
    ['flag unreadable', { active: null }, 500],
  ])('%s -> %s', (_n, over, status) => {
    const out = killSwitchResponse(r(over));
    expect(out.status).toBe(status);
    expect(out.body).toMatchObject({ success: status === 200, ...r(over) });
    expect(Boolean(out.body.error)).toBe(status === 500);
  });

  it('a partial activation says the flag is on and names the failed step', () => {
    const { error } = killSwitchResponse(r({ failed_steps: ['disable_agents'] })).body;
    expect(error).toContain('The flag is ON');
    expect(error).toContain('disable_agents');
  });
});
