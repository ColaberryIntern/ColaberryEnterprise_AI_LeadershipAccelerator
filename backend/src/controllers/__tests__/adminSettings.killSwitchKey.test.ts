/**
 * Stop guard rule 8 (plan D16): PATCH /api/admin/settings refuses
 * `system_kill_switch` with 400 and writes nothing, so the generic settings
 * writer can never clear a stop. Every other key is saved as before.
 */
const mockSetMultiple = jest.fn();
const mockGetAll = jest.fn();
jest.mock('../../services/settingsService', () => ({
  setMultipleSettings: (...a: unknown[]) => mockSetMultiple(...a),
  getAllSettings: (...a: unknown[]) => mockGetAll(...a),
}));
jest.mock('../../services/ledgerService', () => ({ listEvents: jest.fn(), getEventTypes: jest.fn() }));
jest.mock('../../services/digestService', () => ({ compileDigestData: jest.fn() }));
jest.mock('../../services/emailService', () => ({ sendDigestEmail: jest.fn() }));

import { handleUpdateSettings, KILL_SWITCH_SETTING_KEY } from '../adminSettingsController';

function call(body: unknown) {
  const res: { statusCode: number; body: unknown; status: jest.Mock; json: jest.Mock } = {
    statusCode: 200, body: undefined,
    status: jest.fn(function (this: { statusCode: number }, c: number) { this.statusCode = c; return this; }),
    json: jest.fn(function (this: { body: unknown }, b: unknown) { this.body = b; return this; }),
  };
  const next = jest.fn();
  const req = { body, admin: { sub: 'admin-1' } };
  return { promise: handleUpdateSettings(req as never, res as never, next), res, next };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSetMultiple.mockResolvedValue(undefined);
  mockGetAll.mockResolvedValue({ a: 1 });
});

describe('PATCH /api/admin/settings and the kill-switch key', () => {
  it.each([false, true, 'false', null])('refuses system_kill_switch=%p with 400 and writes nothing', async (value) => {
    const { promise, res } = call({ system_kill_switch: value });
    await promise;
    expect(res.statusCode).toBe(400);
    expect(String((res.body as { error: string }).error)).toMatch(/kill-switch/);
    expect(mockSetMultiple).not.toHaveBeenCalled();
  });

  it('a mixed request is refused whole: the other keys are not written either', async () => {
    const { promise, res } = call({ test_mode_enabled: false, system_kill_switch: false });
    await promise;
    expect(res.statusCode).toBe(400);
    expect(mockSetMultiple).not.toHaveBeenCalled();
  });

  it('other keys are saved exactly as before', async () => {
    const { promise, res } = call({ test_mode_enabled: false });
    await promise;
    expect(res.statusCode).toBe(200);
    expect(mockSetMultiple).toHaveBeenCalledWith({ test_mode_enabled: false }, 'admin-1');
  });

  it('the key matches launchSafety.KILL_SWITCH_KEY', () => {
    // Read from source rather than importing launchSafety (it pulls in the models).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const src: string = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'services', 'launchSafety.ts'), 'utf8');
    const m = src.match(/export const KILL_SWITCH_KEY = '([^']+)'/);
    expect(m && m[1]).toBe(KILL_SWITCH_SETTING_KEY);
  });
});
