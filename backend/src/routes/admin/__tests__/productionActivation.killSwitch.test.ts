/**
 * Stop guard rule 8 (plan D16): production-activate never clears the kill switch.
 *
 *  - execute while the switch is on, or cannot be read: 409, before ANY read or
 *    write (no campaign activated, no setting written, no agent re-enabled);
 *  - execute with the switch off: never writes `system_kill_switch`;
 *  - dry-run while stopped: 200, writes nothing, warns that execute is refused,
 *    and no longer advertises clearing the switch;
 *  - the route needs a FULL admin: when requireFullAdmin refuses, the handler
 *    never runs.
 */
const mockCampaignFindAll = jest.fn();
const mockCampaignUpdate = jest.fn();
const mockActivateCampaign = jest.fn();
const mockGetSetting = jest.fn();
const mockSetSetting = jest.fn();
const mockStrict = jest.fn();
const mockAgentFindAll = jest.fn();
const mockAgentUpdate = jest.fn();
const mockCohortFindAll = jest.fn();
const mockFullAdmin = jest.fn();

jest.mock('../../../models', () => ({
  Cohort: { findAll: (...a: unknown[]) => mockCohortFindAll(...a) },
  Enrollment: { count: jest.fn().mockResolvedValue(0) },
  Campaign: { findAll: (...a: unknown[]) => mockCampaignFindAll(...a), update: (...a: unknown[]) => mockCampaignUpdate(...a) },
  CampaignLead: { count: jest.fn().mockResolvedValue(0) },
  ScheduledEmail: { count: jest.fn().mockResolvedValue(0) },
  AiAgent: { findAll: (...a: unknown[]) => mockAgentFindAll(...a), update: (...a: unknown[]) => mockAgentUpdate(...a) },
}));
jest.mock('../../../config/database', () => ({ sequelize: { query: jest.fn().mockResolvedValue([]) } }));
jest.mock('../../../services/campaignService', () => ({ activateCampaign: (...a: unknown[]) => mockActivateCampaign(...a) }));
jest.mock('../../../services/settingsService', () => ({ getSetting: (...a: unknown[]) => mockGetSetting(...a), setSetting: (...a: unknown[]) => mockSetSetting(...a) }));
jest.mock('../../../services/launchSafety', () => ({
  isKillSwitchActive: jest.fn().mockResolvedValue(false),
  isKillSwitchActiveStrict: (...a: unknown[]) => mockStrict(...a),
}));
jest.mock('../../../middlewares/authMiddleware', () => ({
  requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
  requireFullAdmin: (...a: unknown[]) => mockFullAdmin(...a),
}));

import express from 'express';
import request from 'supertest';
import productionActivationRoute from '../productionActivationRoute';

const app = express().use(express.json()).use(productionActivationRoute);
const post = (mode: 'dry-run' | 'execute') => request(app).post(`/api/admin/production-activate?mode=${mode}`).send({});

const DRAFT = { id: 'c-draft', name: 'Cold Outbound Q4', status: 'draft', type: 'cold_outbound', settings: { test_mode_enabled: true } };
const DISABLED_AGENT = { id: 'a1', agent_name: 'Outbound Agent', category: 'outbound', enabled: false };

let errSpy: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
  mockFullAdmin.mockImplementation((_req: unknown, _res: unknown, next: () => void) => next());
  mockCohortFindAll.mockResolvedValue([]);
  mockCampaignFindAll.mockResolvedValue([DRAFT]);
  mockCampaignUpdate.mockResolvedValue([1]);
  mockAgentFindAll.mockResolvedValue([DISABLED_AGENT]);
  mockAgentUpdate.mockResolvedValue([1]);
  mockActivateCampaign.mockResolvedValue(undefined);
  mockGetSetting.mockResolvedValue(true); // test mode + sandbox "on", so execute WOULD write settings
  mockSetSetting.mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

const killSwitchWrites = () => mockSetSetting.mock.calls.filter((c) => c[0] === 'system_kill_switch');

describe.each([
  ['on', () => mockStrict.mockResolvedValue(true), 'flag_on'],
  ['unreadable', () => mockStrict.mockRejectedValue(new Error('db down')), 'unreadable'],
])('execute while the switch is %s', (_label, arrange, cause) => {
  it('returns 409 and reads or writes nothing', async () => {
    arrange();
    const res = await post('execute');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'kill_switch_active', cause });
    expect(mockCohortFindAll).not.toHaveBeenCalled();
    expect(mockActivateCampaign).not.toHaveBeenCalled();
    expect(mockCampaignUpdate).not.toHaveBeenCalled();
    expect(mockSetSetting).not.toHaveBeenCalled();
    expect(mockAgentUpdate).not.toHaveBeenCalled();
  });

  it('dry-run still answers 200, writes nothing, and warns that execute is refused', async () => {
    arrange();
    const res = await post('dry-run');
    expect(res.status).toBe(200);
    expect(mockSetSetting).not.toHaveBeenCalled();
    expect(mockActivateCampaign).not.toHaveBeenCalled();
    expect(mockAgentUpdate).not.toHaveBeenCalled();
    expect(res.body.phase_1_system_state.kill_switch).toBe(cause);
    expect(res.body.warnings.join('\n')).toMatch(/execute will be refused/);
    expect(res.body.phase_4_modes_cleared.would_clear).not.toHaveProperty('system_kill_switch');
  });
});

describe('execute with the switch off', () => {
  it('runs the phases but never writes system_kill_switch', async () => {
    mockStrict.mockResolvedValue(false);
    const res = await post('execute');
    expect(res.status).toBe(200);
    expect(mockActivateCampaign).toHaveBeenCalledWith('c-draft'); // control: execute really ran
    expect(mockSetSetting).toHaveBeenCalledWith('test_mode_enabled', false);
    expect(killSwitchWrites()).toEqual([]);
    expect(res.body.phase_4_modes_cleared).not.toHaveProperty('system_kill_switch');
    expect(res.body.phase_1_system_state.kill_switch).toBe('off');
  });
});

describe('full-admin requirement', () => {
  it('a caller refused by requireFullAdmin never reaches the handler', async () => {
    mockStrict.mockResolvedValue(false);
    mockFullAdmin.mockImplementation((_req: unknown, res: express.Response) => { res.status(403).json({ error: 'full admin only' }); });
    const res = await post('execute');
    expect(res.status).toBe(403);
    expect(mockStrict).not.toHaveBeenCalled();
    expect(mockActivateCampaign).not.toHaveBeenCalled();
    expect(mockSetSetting).not.toHaveBeenCalled();
  });
});

it('the source has no remaining write of the kill-switch key', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const src: string = require('fs').readFileSync(require('path').join(__dirname, '..', 'productionActivationRoute.ts'), 'utf8');
  expect(src).not.toMatch(/setSetting\(\s*['"]system_kill_switch/);
  expect(errSpy).toBeDefined();
});
