/**
 * Alert thresholds (AO8.3), editable in Setup by an owner or admin. Stored as one setting; any field not set falls back
 * to the default the triggers shipped with (AO5.1), so an empty setting behaves exactly as before. Every save is
 * audited (settingAudit): who changed what, from what, to what, when.
 */
import { z } from 'zod';
import { getSetting, setSetting } from '../../settingsService';
import { auditedSave } from './settingAudit';

export const THRESHOLDS_SETTING = 'admissions_ops_alert_thresholds';
export const DEFAULT_THRESHOLDS = {
  paid_window_days: 90, registered_window_days: 30, inactive_days: 7, long_idle_days: 30, renewal_annual_days: 14, renewal_monthly_days: 7,
};
export type Thresholds = typeof DEFAULT_THRESHOLDS;

const days = (min: number, max: number) => z.number().int().min(min).max(max);
export const ThresholdsInput = z.object({
  paid_window_days: days(7, 365), registered_window_days: days(1, 120), inactive_days: days(1, 60), long_idle_days: days(2, 365),
  renewal_annual_days: days(1, 60), renewal_monthly_days: days(1, 28),
}).strict().refine((t) => t.long_idle_days > t.inactive_days, { message: 'Long idle must be more days than inactive.', path: ['long_idle_days'] });

/** The thresholds in force: the stored setting over the defaults. A malformed stored value falls back to the defaults. */
export async function readThresholds(): Promise<Thresholds> {
  const stored: unknown = await getSetting(THRESHOLDS_SETTING);
  const merged = { ...DEFAULT_THRESHOLDS, ...(stored && typeof stored === 'object' ? stored as Partial<Thresholds> : {}) };
  const ok = ThresholdsInput.safeParse(merged);
  return ok.success ? ok.data : DEFAULT_THRESHOLDS;
}

export async function saveThresholds(next: Thresholds, by: string, adminId: string | undefined): Promise<Thresholds> {
  const before = await readThresholds();
  const editor = adminId && z.string().uuid().safeParse(adminId).success ? adminId : undefined;
  await auditedSave(THRESHOLDS_SETTING, before, next, by, (v) => setSetting(THRESHOLDS_SETTING, v, editor));
  return next;
}
