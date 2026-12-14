/**
 * The `ghl_account_routes` DEFAULT must route the alumni group to School of Data Analytics.
 *
 * WHY THIS TEST EXISTS. Production carries a `ghl_account_routes` row, and a row always wins over
 * DEFAULTS, so this default is dormant: changing it moves no lead today. That is exactly what makes
 * it worth a test. The default is what answers if that row is ever deleted, and until 2026-12-11
 * the answer for `alumni` was "not in the map", which the routing layer reads as the DEFAULT
 * account - Agent Cory AI, an outbound dialer. The failure mode is therefore silent by
 * construction: nothing throws, nothing logs, leads simply start being created in the dialer.
 *
 * A test that asserts live behaviour would pass either way, because the row masks the default. So
 * these assertions deliberately exercise the no-row path, which is the only path where the bug is
 * observable at all.
 *
 * Both read paths are covered. `getSetting` is the single-key path; `getSettingsByKeys` is the
 * batched one the GoHighLevel contact-link resolver uses, and it has its own separate fallback
 * line. One could be fixed while the other kept the old answer, so neither is assumed from the
 * other.
 */
import SystemSetting from '../../models/SystemSetting';
import { getSetting, getSettingsByKeys } from '../settingsService';

jest.mock('../../models/SystemSetting', () => ({
  __esModule: true,
  default: { findOne: jest.fn(), findAll: jest.fn() },
}));
jest.mock('../ledgerService', () => ({ logEvent: jest.fn() }));

const mockModel = SystemSetting as unknown as {
  findOne: jest.Mock;
  findAll: jest.Mock;
};

const SCHOOL = 'school_of_data_analytics';

describe('ghl_account_routes default', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // No row for any key: every read falls through to DEFAULTS.
    mockModel.findOne.mockResolvedValue(null);
    mockModel.findAll.mockResolvedValue([]);
  });

  describe('getSetting, the single-key path', () => {
    it('routes the alumni group to School of Data Analytics when no row exists', async () => {
      const routes = await getSetting('ghl_account_routes');
      expect(routes.alumni).toBe(SCHOOL);
    });

    it('still routes the two groups that were already there', async () => {
      // Control: the alumni line must be an addition, not a replacement. If this fails, the new
      // key was pasted over an existing one rather than added beside it.
      const routes = await getSetting('ghl_account_routes');
      expect(routes.open_house).toBe(SCHOOL);
      expect(routes.training_colaberry).toBe(SCHOOL);
    });

    it('leaves an unrouted group absent rather than inventing an account for it', async () => {
      // Control: absence is a real answer here. The routing layer reads "no key" as the default
      // account, so a map that answered something for every string would hide real gaps.
      const routes = await getSetting('ghl_account_routes');
      expect(routes.apollo).toBeUndefined();
      expect(routes.__not_a_real_group__).toBeUndefined();
    });
  });

  describe('getSettingsByKeys, the path the link resolver uses', () => {
    it('routes the alumni group to School of Data Analytics when no row exists', async () => {
      const settings = await getSettingsByKeys(['ghl_account_routes']);
      expect(settings.ghl_account_routes.alumni).toBe(SCHOOL);
    });

    it('answers every key asked for, with null for one that has no default', async () => {
      // Control: proves the fallback loop ran for the whole list, so a passing alumni assertion
      // above cannot be an artefact of only the first key being populated.
      const settings = await getSettingsByKeys(['ghl_account_routes', '__no_such_setting__']);
      expect(Object.keys(settings).sort()).toEqual(['__no_such_setting__', 'ghl_account_routes']);
      expect(settings.__no_such_setting__).toBeNull();
    });
  });

  describe('a stored row still wins', () => {
    it('returns the database value, not the default, when a row exists', async () => {
      // This is the state production is actually in. Asserting it keeps the test honest about what
      // the default does and does not control: it is a fallback, never an override.
      mockModel.findOne.mockResolvedValue({ value: { alumni: 'somewhere_else' } });
      const routes = await getSetting('ghl_account_routes');
      expect(routes.alumni).toBe('somewhere_else');
      expect(routes.open_house).toBeUndefined();
    });

    it('returns the database value in the batched path too', async () => {
      mockModel.findAll.mockResolvedValue([
        { key: 'ghl_account_routes', value: { alumni: 'somewhere_else' } },
      ]);
      const settings = await getSettingsByKeys(['ghl_account_routes']);
      expect(settings.ghl_account_routes.alumni).toBe('somewhere_else');
    });
  });
});
