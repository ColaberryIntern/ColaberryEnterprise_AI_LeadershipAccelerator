/**
 * The audit of Admissions & Ops setting edits (AO8.3): one append-only row per save, with the value before and after
 * and who made it. Never updated or deleted. A save that changes nothing is still recorded (someone pressed Save).
 */
import AdmissionsOpsSettingChange from '../../../models/AdmissionsOpsSettingChange';

export async function recordSettingChange(setting: string, before: unknown, after: unknown, by: string): Promise<void> {
  await AdmissionsOpsSettingChange.create({ setting, old_value: before ?? null, new_value: after ?? null, changed_by: by });
}

/**
 * Save a setting and its audit row together. The setting is written, then the audit row; if the audit row cannot be
 * written, the setting is put back to what it was (a compensating write) and the error is raised, so a setting never
 * changes without its audit row. If putting it back fails too, both errors are logged.
 */
export async function auditedSave<T>(setting: string, before: T, after: T, by: string, write: (v: T) => Promise<void>): Promise<void> {
  await write(after);
  try { await recordSettingChange(setting, before, after, by); } catch (err) {
    await write(before).catch((restoreErr: unknown) => console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend',
      event: 'admissions_ops_setting_restore_failed', outcome: 'failure', error_class: (restoreErr as { name?: string })?.name ?? 'DatabaseError', context: { setting } })));
    throw err;
  }
}

export async function listSettingChanges(limit = 50) {
  const rows = await AdmissionsOpsSettingChange.findAll({ order: [['changed_at', 'DESC']], limit });
  return rows.map((r) => ({ id: r.id, setting: r.setting, old_value: r.old_value, new_value: r.new_value, changed_by: r.changed_by, changed_at: new Date(r.changed_at).toISOString() }));
}
