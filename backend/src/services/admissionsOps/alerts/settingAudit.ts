/**
 * The audit of Admissions & Ops setting edits (AO8.3): one append-only row per save, with the value before and after
 * and who made it. Never updated or deleted. A save that changes nothing is still recorded (someone pressed Save).
 */
import AdmissionsOpsSettingChange from '../../../models/AdmissionsOpsSettingChange';

export async function recordSettingChange(setting: string, before: unknown, after: unknown, by: string): Promise<void> {
  await AdmissionsOpsSettingChange.create({ setting, old_value: before ?? null, new_value: after ?? null, changed_by: by });
}

export async function listSettingChanges(limit = 50) {
  const rows = await AdmissionsOpsSettingChange.findAll({ order: [['changed_at', 'DESC']], limit });
  return rows.map((r) => ({ id: r.id, setting: r.setting, old_value: r.old_value, new_value: r.new_value, changed_by: r.changed_by, changed_at: new Date(r.changed_at).toISOString() }));
}
