/**
 * A GHL v2 Private Integration Token must not reach a browser, a log, or be destroyed by a save.
 *
 * WHY THIS EXISTS. `getAllSettings` is read by one caller, the admin settings controller, which
 * returns it to an admin browser; and `setSetting` writes every new value into the ledger in
 * plain text. The v2 migration introduces token settings, so without this the migration would
 * have WIDENED an inherited exposure.
 *
 * THE THIRD TEST IS THE ONE THAT MATTERS MOST. Redacting a value that a save-everything form
 * will PATCH straight back is a trap: `AdminSettingsPage.handleSave` sends the entire settings
 * object it last loaded, so the placeholder would overwrite the real token and un-provision the
 * account. The sync would then withhold every lead, and nobody would connect that to having
 * edited an unrelated field.
 */
const findAll = jest.fn();
const findOne = jest.fn();
const create = jest.fn();
const logEvent = jest.fn();

jest.mock('../../models/SystemSetting', () => ({
  __esModule: true,
  default: {
    findAll: (...a: unknown[]) => findAll(...a),
    findOne: (...a: unknown[]) => findOne(...a),
    create: (...a: unknown[]) => create(...a),
  },
}));
jest.mock('../ledgerService', () => ({ logEvent: (...a: unknown[]) => logEvent(...a) }));

import {
  getAllSettings,
  setSetting,
  isSecretSettingKey,
  SECRET_PLACEHOLDER,
} from '../settingsService';

beforeEach(() => {
  findAll.mockReset();
  findOne.mockReset();
  create.mockReset();
  logEvent.mockReset();
  logEvent.mockResolvedValue(undefined);
  create.mockResolvedValue(undefined);
});

describe('which keys are secret', () => {
  it('covers the default account and every namespaced one', () => {
    expect(isSecretSettingKey('ghl_v2_token')).toBe(true);
    expect(isSecretSettingKey('ghl_v2_token_school_of_data_analytics')).toBe(true);
  });

  it('does not sweep in the location, which is not a secret and IS needed by the UI', () => {
    expect(isSecretSettingKey('ghl_v2_location')).toBe(false);
    expect(isSecretSettingKey('ghl_v2_version')).toBe(false);
    expect(isSecretSettingKey('ghl_brand_routes')).toBe(false);
  });
});

describe('reading settings', () => {
  it('reports THAT a token is on file, never the token', async () => {
    findAll.mockResolvedValue([
      { key: 'ghl_v2_token', value: 'pit-super-secret' },
      { key: 'ghl_v2_location', value: 'JFWwp8q7l6T12NWTIOKG' },
    ]);

    const all = await getAllSettings();

    expect(all.ghl_v2_token).toBe(SECRET_PLACEHOLDER);
    expect(JSON.stringify(all)).not.toContain('pit-super-secret');
    // The location is not a secret: the UI needs it to say which sub-account a brand writes to.
    expect(all.ghl_v2_location).toBe('JFWwp8q7l6T12NWTIOKG');
  });

  it('an unprovisioned account reads as empty, not as set', async () => {
    findAll.mockResolvedValue([{ key: 'ghl_v2_token_school_of_data_analytics', value: '' }]);
    const all = await getAllSettings();
    expect(all.ghl_v2_token_school_of_data_analytics).toBe('');
  });
});

describe('writing settings', () => {
  it('THE TRAP: saving the placeholder back does NOT destroy the token', async () => {
    await setSetting('ghl_v2_token', SECRET_PLACEHOLDER, 'admin-1');

    expect(findOne).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('a real token still writes, and its VALUE never reaches the ledger', async () => {
    findOne.mockResolvedValue(null);

    await setSetting('ghl_v2_token', 'pit-super-secret', 'admin-1');

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ key: 'ghl_v2_token', value: 'pit-super-secret' }));
    const [[, , , , payload]] = logEvent.mock.calls;
    expect(JSON.stringify(payload)).not.toContain('pit-super-secret');
    expect(payload).toEqual({ value: '__redacted__' });
  });

  it('replacing a token logs neither the old nor the new value', async () => {
    const update = jest.fn().mockResolvedValue(undefined);
    findOne.mockResolvedValue({ value: 'pit-old-secret', update });

    await setSetting('ghl_v2_token', 'pit-new-secret', 'admin-1');

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ value: 'pit-new-secret' }));
    const [[, , , , payload]] = logEvent.mock.calls;
    const dumped = JSON.stringify(payload);
    expect(dumped).not.toContain('pit-old-secret');
    expect(dumped).not.toContain('pit-new-secret');
  });

  it('the CONTROL: a non-secret setting still logs its real value', async () => {
    // Without this, "secrets are redacted" would also hold for a function that redacted
    // everything, which would gut the audit trail.
    findOne.mockResolvedValue(null);

    await setSetting('ghl_v2_version', 'v3', 'admin-1');

    const [[, , , , payload]] = logEvent.mock.calls;
    expect(payload).toEqual({ value: 'v3' });
  });
});
