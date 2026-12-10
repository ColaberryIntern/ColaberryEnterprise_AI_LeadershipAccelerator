import { settingsPatchPayload, KILL_SWITCH_SETTING_KEY } from '../adminSettingsPayload';

describe('settingsPatchPayload (stop-guard rule 8)', () => {
  it('drops system_kill_switch whatever its value', () => {
    for (const value of [true, false, 'true', null]) {
      const out = settingsPatchPayload({ [KILL_SWITCH_SETTING_KEY]: value, test_mode_enabled: true });
      expect(Object.prototype.hasOwnProperty.call(out, 'system_kill_switch')).toBe(false);
      expect(out).toEqual({ test_mode_enabled: true });
    }
  });

  it('keeps every other key and does not mutate the input', () => {
    const input = { system_kill_switch: false, a: 1, b: 'x' };
    expect(settingsPatchPayload(input)).toEqual({ a: 1, b: 'x' });
    expect(input).toEqual({ system_kill_switch: false, a: 1, b: 'x' });
  });

  it('an empty object stays empty', () => {
    expect(settingsPatchPayload({})).toEqual({});
  });
});
