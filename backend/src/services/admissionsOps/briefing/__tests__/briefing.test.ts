// AO8.3 the morning briefing: deterministic from open alerts, stored once per (Central day, recipient) so a re-run of
// the cron stores nothing twice, due by the Central wall clock across both DST changes, a zero-alert day said plainly;
// threshold and schedule edits are audited.
const briefings: Array<Record<string, unknown>> = [];
const changes: Array<Record<string, unknown>> = [];
const settings = new Map<string, unknown>();
const mockAlerts = jest.fn();
jest.mock('../../../../models/AdmissionsOpsBriefing', () => ({ __esModule: true, default: {
  findOrCreate: jest.fn(async ({ where, defaults }: { where: { brief_key: string }; defaults: Record<string, unknown> }) => {
    const hit = briefings.find((b) => b.brief_key === where.brief_key); if (hit) return [hit, false];
    const row = { id: `b-${briefings.length + 1}`, created_at: new Date('2026-11-30T13:30:00Z'), ...defaults }; briefings.push(row); return [row, true];
  }),
  findOne: jest.fn(async ({ where }: { where: { brief_key: string } }) => briefings.find((b) => b.brief_key === where.brief_key) ?? null),
} }));
jest.mock('../../../../models/AdmissionsOpsSettingChange', () => ({ __esModule: true, default: {
  create: jest.fn(async (r: Record<string, unknown>) => { changes.push({ id: `c-${changes.length + 1}`, changed_at: new Date(), ...r }); }),
  findAll: jest.fn(async () => [...changes].reverse()),
} }));
jest.mock('../../../../models/AdmissionsOpsAlert', () => ({ __esModule: true, default: { findAll: (...a: unknown[]) => mockAlerts(...a) } }));
jest.mock('../../../settingsService', () => ({ getSetting: async (k: string) => settings.get(k) ?? null, setSetting: async (k: string, v: unknown) => { settings.set(k, v); } }));

import { centralClock, composeBriefing, isDue, type OpenAlert } from '../briefingRules';
import { briefingFor, generateBriefings, readSchedule, saveSchedule, SCHEDULE_SETTING } from '../briefingService';
import { DEFAULT_THRESHOLDS, readThresholds, saveThresholds, ThresholdsInput, THRESHOLDS_SETTING } from '../../alerts/thresholds';
import { listSettingChanges } from '../../alerts/settingAudit';

const alert = (id: string, section: string, day: string, subject: string): OpenAlert => ({ id, trigger: 't', section, subject_label: subject, reason: `${subject} needs a look.`, alert_day: day });
const ALERTS = [alert('a1', 'students', '2026-11-25', 'Lena'), alert('a2', 'payments', '2026-11-28', 'Dana'), alert('a3', 'admissions', '2026-11-20', 'Marcus'), alert('a4', 'payments', '2026-11-26', 'Kevin')];
beforeEach(() => { briefings.length = 0; changes.length = 0; settings.clear(); jest.clearAllMocks(); mockAlerts.mockResolvedValue(ALERTS.map((a) => ({ ...a }))); });

describe('AO8.3 the briefing is deterministic', () => {
  it('counts by section, money first, and starts with the oldest payment', () => {
    const b = composeBriefing('2026-11-30', ALERTS);
    expect(b.by_section).toEqual([{ section: 'payments', n: 2 }, { section: 'admissions', n: 1 }, { section: 'students', n: 1 }]);
    expect(b.start_with.map((s) => s.subject)).toEqual(['Kevin', 'Dana', 'Marcus']);
    expect(b.headline).toBe('4 things need you: 2 in Payments, 1 in Admissions, 1 in Students. Start with Kevin.');
    expect(composeBriefing('2026-11-30', [...ALERTS].reverse())).toEqual(b);
  });
  it('a zero-alert day says so plainly', () => {
    expect(composeBriefing('2026-11-30', [])).toEqual({ day: '2026-11-30', total: 0, by_section: [], start_with: [], headline: 'Nothing needs you this morning. No alert is open.' });
    expect(composeBriefing('2026-11-30', [ALERTS[0]]).headline).toBe('1 thing needs you: 1 in Students. Start with Lena.');
  });
});

describe('AO8.3 due by the Central wall clock, across DST', () => {
  it('07:30 Central is 13:30 UTC in winter and 12:30 UTC in summer; never an hour off', () => {
    expect(centralClock(new Date('2026-11-30T13:30:00Z'))).toEqual({ day: '2026-11-30', time: '07:30' });
    expect(centralClock(new Date('2026-07-15T12:30:00Z'))).toEqual({ day: '2026-07-15', time: '07:30' });
    expect(isDue(new Date('2026-11-30T13:29:00Z'), '07:30')).toBe(false);
    expect(isDue(new Date('2026-11-30T13:30:00Z'), '07:30')).toBe(true);
  });
  it('the change days themselves: Nov 1 2026 (fall back) and Mar 14 2027 (spring forward)', () => {
    expect(centralClock(new Date('2026-11-01T13:30:00Z')).time).toBe('07:30'); // CST from 02:00 that morning
    expect(centralClock(new Date('2027-03-14T12:30:00Z')).time).toBe('07:30'); // CDT from 02:00 that morning
    expect(centralClock(new Date('2026-11-01T05:30:00Z'))).toEqual({ day: '2026-11-01', time: '00:30' });
  });
});

describe('AO8.3 re-running the cron stores nothing twice', () => {
  const NOW = new Date('2026-11-30T13:45:00Z'); // 07:45 Central
  it('before the time nothing is stored; at the time one per recipient; every re-run after stores nothing', async () => {
    settings.set(SCHEDULE_SETTING, { time: '07:30', recipients: ['taiwo@example.test', 'ali@example.test'] });
    expect(await generateBriefings(new Date('2026-11-30T13:15:00Z'))).toMatchObject({ due: false, created: 0 });
    expect(await generateBriefings(NOW)).toEqual({ due: true, day: '2026-11-30', recipients: 2, created: 2 });
    mockAlerts.mockResolvedValue([]); // the alerts changed: today's briefings are already stored and stay as they were
    expect(await generateBriefings(new Date('2026-11-30T14:00:00Z'))).toMatchObject({ created: 0 });
    expect(await generateBriefings(new Date('2026-11-30T17:45:00Z'))).toMatchObject({ created: 0 });
    expect(briefings).toHaveLength(2);
    expect((await briefingFor('Taiwo@Example.test', NOW))?.body).toMatchObject({ total: 4 });
    expect(await briefingFor('someone@example.test', NOW)).toBeNull();
  });
  it('a new Central day is a new briefing; no recipients stores nothing', async () => {
    expect(await generateBriefings(NOW)).toMatchObject({ recipients: 0, created: 0 });
    settings.set(SCHEDULE_SETTING, { time: '07:30', recipients: ['taiwo@example.test'] });
    await generateBriefings(NOW);
    await generateBriefings(new Date('2026-12-01T13:45:00Z'));
    expect(briefings.map((b) => b.brief_day)).toEqual(['2026-11-30', '2026-12-01']);
  });
  it('a malformed stored schedule falls back to the default (07:30, nobody)', async () => {
    settings.set(SCHEDULE_SETTING, { time: '7.30', recipients: 'everyone' });
    expect(await readSchedule()).toEqual({ time: '07:30', recipients: [] });
  });
});

describe('AO8.3 threshold and schedule edits are audited', () => {
  it('every save records before, after and who; the thresholds in force change', async () => {
    expect(await readThresholds()).toEqual(DEFAULT_THRESHOLDS);
    await saveThresholds({ ...DEFAULT_THRESHOLDS, inactive_days: 10 }, 'ali@example.test', 'not-a-uuid');
    await saveSchedule({ time: '08:00', recipients: ['Taiwo@Example.test', 'taiwo@example.test'] }, 'ali@example.test', undefined);
    expect((await readThresholds()).inactive_days).toBe(10);
    expect(await readSchedule()).toEqual({ time: '08:00', recipients: ['taiwo@example.test'] });
    const log = await listSettingChanges();
    expect(log.map((c) => [c.setting, c.changed_by])).toEqual([[SCHEDULE_SETTING, 'ali@example.test'], [THRESHOLDS_SETTING, 'ali@example.test']]);
    expect(log[1]).toMatchObject({ old_value: DEFAULT_THRESHOLDS, new_value: { ...DEFAULT_THRESHOLDS, inactive_days: 10 } });
  });
  it('thresholds are bounded; long idle must exceed inactive; a malformed stored value falls back to the defaults', async () => {
    expect(ThresholdsInput.safeParse({ ...DEFAULT_THRESHOLDS, inactive_days: 0 }).success).toBe(false);
    expect(ThresholdsInput.safeParse({ ...DEFAULT_THRESHOLDS, long_idle_days: 7 }).success).toBe(false);
    expect(ThresholdsInput.safeParse({ ...DEFAULT_THRESHOLDS, extra: 1 }).success).toBe(false);
    settings.set(THRESHOLDS_SETTING, { inactive_days: 'seven' });
    expect(await readThresholds()).toEqual(DEFAULT_THRESHOLDS);
  });
});

describe('AO8.3 the briefing time stays inside the job window', () => {
  it('the window edges are accepted; a briefing set to 11:30 is stored at 11:30 and, if that run is missed, by the 11:45 retry; outside is refused', async () => {
    const { ScheduleInput } = jest.requireActual('../briefingService');
    expect(['05:00', '11:30'].map((time) => ScheduleInput.safeParse({ time, recipients: [] }).success)).toEqual([true, true]);
    expect(['04:45', '11:45', '12:00', '13:00'].map((time) => ScheduleInput.safeParse({ time, recipients: [] }).success)).toEqual([false, false, false, false]);
    settings.set(SCHEDULE_SETTING, { time: '11:30', recipients: ['taiwo@example.test'] });
    expect(await generateBriefings(new Date('2026-11-30T17:15:00Z'))).toMatchObject({ due: false, created: 0 }); // 11:15 Central
    // The 11:30 run was missed (a restart): the 11:45 run, the last of the day, still stores it.
    expect(await generateBriefings(new Date('2026-11-30T17:45:00Z'))).toMatchObject({ due: true, created: 1 });
  });
  it('a stored schedule that no longer validates is logged, not silently dropped', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    settings.set(SCHEDULE_SETTING, { time: '13:00', recipients: ['taiwo@example.test'] });
    expect(await readSchedule()).toEqual({ time: '07:30', recipients: [] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('admissions_ops_briefing_schedule_invalid'));
    warn.mockRestore();
  });
});

describe('AO8.3 a setting never changes without its audit row', () => {
  it('when the audit write fails, the setting is put back and the save fails', async () => {
    const Change = jest.requireMock('../../../../models/AdmissionsOpsSettingChange').default;
    Change.create.mockRejectedValueOnce(Object.assign(new Error('db down'), { name: 'ConnectionError' }));
    await expect(saveThresholds({ ...DEFAULT_THRESHOLDS, inactive_days: 12 }, 'ali@example.test', undefined)).rejects.toThrow('db down');
    expect(await readThresholds()).toEqual(DEFAULT_THRESHOLDS);
    Change.create.mockRejectedValueOnce(new Error('db down'));
    await expect(saveSchedule({ time: '08:00', recipients: ['a@example.test'] }, 'ali@example.test', undefined)).rejects.toThrow('db down');
    expect(await readSchedule()).toEqual({ time: '07:30', recipients: [] });
    expect(changes).toHaveLength(0);
  });
});
