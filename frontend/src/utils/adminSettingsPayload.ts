/**
 * Stop guard rule 8 (plan D16): the Admin Settings page saves the whole settings
 * object it loaded, and that object includes `system_kill_switch`. Only the
 * kill-switch control (POST /api/admin/system/kill-switch) may change the switch,
 * and PATCH /api/admin/settings now refuses the key with 400. So the page never
 * sends it.
 */
export const KILL_SWITCH_SETTING_KEY = 'system_kill_switch';

/** A copy of the settings without the kill-switch key. Never mutates the input. */
export function settingsPatchPayload(settings: Record<string, unknown>): Record<string, unknown> {
  const { [KILL_SWITCH_SETTING_KEY]: _omitted, ...rest } = settings;
  return rest;
}
