import api from '../utils/api';

/** The morning briefing and the alert settings (AO8.3). Mirrors backend routes/admin/admissionsOpsBriefingRoutes.ts.
 *  Its own module so screens and tests that mock admissionsOpsApi are not affected. */
export interface StoredBriefing {
  body: { day: string; total: number; by_section: Array<{ section: string; n: number }>; start_with: Array<{ alert_id: string; section: string; subject: string; reason: string }>; headline: string };
  created_at: string;
}
export interface Thresholds { paid_window_days: number; registered_window_days: number; inactive_days: number; long_idle_days: number; renewal_annual_days: number; renewal_monthly_days: number }
export interface AlertSettings {
  thresholds: Thresholds; defaults: Thresholds; schedule: { time: string; recipients: string[] }; may_edit: boolean;
  changes: Array<{ id: string; setting: string; old_value: unknown; new_value: unknown; changed_by: string; changed_at: string }>;
}
const BASE = '/api/admin/admissions-ops';
export async function getBriefing(): Promise<{ briefing: StoredBriefing | null; schedule_time: string }> { return (await api.get<{ briefing: StoredBriefing | null; schedule_time: string }>(`${BASE}/briefing`)).data; }
export async function getAlertSettings(): Promise<AlertSettings> { return (await api.get<AlertSettings>(`${BASE}/settings/alerts`)).data; }
export async function saveThresholds(t: Thresholds): Promise<{ thresholds: Thresholds }> { return (await api.put<{ thresholds: Thresholds }>(`${BASE}/settings/thresholds`, t)).data; }
export async function saveSchedule(s: { time: string; recipients: string[] }): Promise<{ schedule: { time: string; recipients: string[] } }> { return (await api.put<{ schedule: { time: string; recipients: string[] } }>(`${BASE}/settings/briefing`, s)).data; }
