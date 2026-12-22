/**
 * RV2.4 post-grade: the target goes through the REAL settingsService.setSetting and the REAL
 * SystemSetting model validation. Only the database round trips (findOne, the save inside create
 * and update) and the ledger event are stubbed, so a value the column would refuse fails here.
 *
 * Why: system_settings.value is JSONB NOT NULL. Clearing once wrote a bare null, which Sequelize
 * rejects before any query; tests that faked the whole settings store could not see it.
 */
jest.mock('../../../ledgerService', () => ({ logEvent: jest.fn(async () => undefined) }));

import SystemSetting from '../../../../models/SystemSetting';
import { TARGET_SETTING_KEY, readTarget, saveTarget, storedValue } from '../targetStore';

let row: SystemSetting | null = null;

beforeEach(() => {
  row = null;
  jest.spyOn(SystemSetting, 'findOne').mockImplementation(async () => row);
  jest.spyOn(SystemSetting, 'create').mockImplementation((async (values: Record<string, unknown>) => {
    const built = SystemSetting.build(values as never);
    await built.validate(); // the model's own rules, as create() applies them before the INSERT
    row = built;
    return built;
  }) as never);
  jest.spyOn(SystemSetting.prototype, 'save').mockImplementation(async function save(this: SystemSetting) {
    await this.validate(); // update() validates, then saves; only the UPDATE itself is skipped
    return this;
  });
});
afterEach(() => jest.restoreAllMocks());

describe('the target against the real SystemSetting model', () => {
  it('a bare null is what the column refuses (the bug this guards)', async () => {
    await expect(SystemSetting.build({ key: TARGET_SETTING_KEY, value: null } as never).validate()).rejects.toThrow(/cannot be null/);
  });

  it('every value saveTarget writes passes the model, cleared included', async () => {
    for (const v of [0, 75_000, 100_000_000, null]) {
      // eslint-disable-next-line no-await-in-loop
      await expect(SystemSetting.build({ key: TARGET_SETTING_KEY, value: storedValue(v) } as never).validate()).resolves.toBeTruthy();
    }
  });

  it('create, then update to a new value, then clear, then set again: each write succeeds', async () => {
    await saveTarget(75_000);
    expect(row!.value).toEqual({ dollars: 75_000 });
    await saveTarget(75_000);
    expect(row!.value).toEqual({ dollars: 75_000 });
    await saveTarget(null);
    expect(row!.value).toEqual({ dollars: null });
    await saveTarget(null); // clearing twice is the same end state
    expect(row!.value).toEqual({ dollars: null });
    await saveTarget(1);
    expect(row!.value).toEqual({ dollars: 1 });
  });

  it('a cleared target reads back as not set, a set one as its dollars', async () => {
    await saveTarget(null);
    expect(await readTarget()).toBeNull();
    await saveTarget(42);
    expect(await readTarget()).toBe(42);
  });

  it('clearing a target that was never set creates the row, not an error', async () => {
    await expect(saveTarget(null)).resolves.toBeUndefined();
    expect(row!.value).toEqual({ dollars: null });
  });
});
