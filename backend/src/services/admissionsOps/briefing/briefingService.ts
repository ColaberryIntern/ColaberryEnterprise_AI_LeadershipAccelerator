/**
 * Morning briefings (AO8.3): one per (Central day, recipient), stored, shown on Today. In-app only (M0 Q12 A): nothing
 * is emailed. The schedule (a Central time and the recipients) is a setting an owner or admin edits in Setup; every save
 * is audited. The job runs every 15 minutes in the morning and stores a briefing only once its time has come and only
 * if that (day, recipient) has none: findOrCreate on the UNIQUE brief_key, so a re-run, a retry or two runs at once
 * store nothing twice. A recipient's briefing is built from the alerts open at that moment.
 */
import { z } from 'zod';
import AdmissionsOpsAlert from '../../../models/AdmissionsOpsAlert';
import AdmissionsOpsBriefing from '../../../models/AdmissionsOpsBriefing';
import { getSetting, setSetting } from '../../settingsService';
import { recordSettingChange } from '../alerts/settingAudit';
import { centralClock, composeBriefing, isDue, type BriefingBody, type OpenAlert } from './briefingRules';

export const SCHEDULE_SETTING = 'admissions_ops_briefing_schedule';
export const DEFAULT_SCHEDULE = { time: '07:30', recipients: [] as string[] };
export type Schedule = typeof DEFAULT_SCHEDULE;
export const ScheduleInput = z.object({
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time like 07:30 (Central).'),
  recipients: z.array(z.string().trim().toLowerCase().email()).max(20),
}).strict();

export async function readSchedule(): Promise<Schedule> {
  const v: unknown = await getSetting(SCHEDULE_SETTING);
  const ok = ScheduleInput.safeParse(v);
  return ok.success ? { time: ok.data.time, recipients: [...new Set(ok.data.recipients)] } : DEFAULT_SCHEDULE;
}

export async function saveSchedule(next: Schedule, by: string, adminId: string | undefined): Promise<Schedule> {
  const before = await readSchedule();
  const clean = { time: next.time, recipients: [...new Set(next.recipients.map((r) => r.trim().toLowerCase()))].sort() };
  await setSetting(SCHEDULE_SETTING, clean, adminId && z.string().uuid().safeParse(adminId).success ? adminId : undefined);
  await recordSettingChange(SCHEDULE_SETTING, before, clean, by);
  return clean;
}

export const briefKey = (day: string, recipient: string) => `${day}|${recipient}`;

async function openAlerts(): Promise<OpenAlert[]> {
  const rows = await AdmissionsOpsAlert.findAll({ where: { status: 'open' }, order: [['alert_day', 'ASC']], limit: 1000 });
  return rows.map((r) => ({ id: r.id, trigger: r.trigger, section: r.section, subject_label: r.subject_label, reason: r.reason, alert_day: r.alert_day }));
}

/** The job: store today's briefing for each recipient once it is due. Returns how many were new. */
export async function generateBriefings(now: Date = new Date()): Promise<{ due: boolean; day: string; recipients: number; created: number }> {
  const schedule = await readSchedule();
  const { day } = centralClock(now);
  if (!isDue(now, schedule.time) || !schedule.recipients.length) return { due: isDue(now, schedule.time), day, recipients: schedule.recipients.length, created: 0 };
  const body = composeBriefing(day, await openAlerts());
  let created = 0;
  for (const recipient of schedule.recipients) {
    const [, isNew] = await AdmissionsOpsBriefing.findOrCreate({ where: { brief_key: briefKey(day, recipient) }, defaults: { brief_key: briefKey(day, recipient), brief_day: day, recipient, body } });
    if (isNew) created += 1;
  }
  return { due: true, day, recipients: schedule.recipients.length, created };
}

/** Today's briefing for one person: the stored one, or null (not on the list, or not due yet). */
export async function briefingFor(recipient: string, now: Date = new Date()): Promise<{ body: BriefingBody; created_at: string } | null> {
  const row = await AdmissionsOpsBriefing.findOne({ where: { brief_key: briefKey(centralClock(now).day, recipient.trim().toLowerCase()) } });
  return row ? { body: row.body as BriefingBody, created_at: new Date(row.created_at).toISOString() } : null;
}
