import {
  centralWeekday, isActiveDay, isCheckTick, normalizeDays, plannedSendTimes, slotIsOpen, slotOpensAtMinute,
  type ScheduleDials,
} from '../autoApproveSchedule';
import { AUTO_APPROVE_DEFAULTS, AutoApproveUpdateSchema, loosens, normalizeSettings } from '../autoApproveSettings';

/** Central wall clock on Tue 2026-12-22 (CST, UTC-6). */
const tue = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 22, h + 6, m));
const DIALS: ScheduleDials = {
  activeDays: [0, 1, 2, 3, 4, 5, 6], checkEveryMinutes: 5, spreadEvenly: true, dailyCap: 3, windowStartHour: 8, windowEndHour: 19,
};

describe('auto-approval schedule: when it may send (Ali, 2026-12-22)', () => {
  it('spreads a cap of 3 across 8:00-19:00 as 8:00, 11:40, 3:20 PM instead of bunching at 8:00', () => {
    expect(plannedSendTimes(DIALS)).toEqual(['8:00 AM', '11:40 AM', '3:20 PM']);
    expect(plannedSendTimes({ ...DIALS, spreadEvenly: false })).toEqual(['8:00 AM', '8:00 AM', '8:00 AM']);
    expect(plannedSendTimes({ ...DIALS, dailyCap: 25 })[24]).toBe('6:33 PM');
    // Every Explorer every 3 days (2026-12-26): 600 a day opens one about every 66 seconds.
    const big = plannedSendTimes({ ...DIALS, dailyCap: 600 });
    expect([big[0], big[1], big[599]]).toEqual(['8:00 AM', '8:01 AM', '6:58 PM']);
  });

  it('holds the next send until its slot opens', () => {
    expect(slotIsOpen(tue(8, 5), 1, DIALS)).toBe(false);
    expect(slotIsOpen(tue(11, 35), 1, DIALS)).toBe(false);
    expect(slotIsOpen(tue(11, 40), 1, DIALS)).toBe(true);
    expect(slotIsOpen(tue(8, 5), 1, { ...DIALS, spreadEvenly: false })).toBe(true);
    expect(slotOpensAtMinute(0, { ...DIALS, windowStartHour: 10 })).toBe(600);
  });

  it('sends only on the chosen Chicago weekdays, read on the Chicago calendar', () => {
    expect(centralWeekday(tue(9))).toBe(2);
    // 11:30 PM Tuesday in Chicago is already Wednesday in UTC.
    expect(centralWeekday(tue(23, 30))).toBe(2);
    const weekdays = [1, 2, 3, 4, 5];
    expect(isActiveDay(tue(9), weekdays)).toBe(true);
    expect(isActiveDay(new Date(Date.UTC(2026, 11, 26, 15)), weekdays)).toBe(false); // Saturday
    expect(isActiveDay(tue(9), [])).toBe(false);
  });

  it('looks every N minutes counted from the window opening, tolerating a late tick', () => {
    expect(isCheckTick(tue(8, 0), 8, 30)).toBe(true);
    expect(isCheckTick(tue(8, 15), 8, 30)).toBe(false);
    expect(isCheckTick(new Date(tue(8, 30).getTime() + 40_000), 8, 30)).toBe(true);
    expect(isCheckTick(tue(8, 31), 8, 1)).toBe(true);
    expect(isCheckTick(tue(7, 30), 8, 30)).toBe(false);
    expect(isCheckTick(tue(13, 25), 8, 5)).toBe(true);
  });

  it('stores only real weekdays; missing means every day, an empty list means none', () => {
    expect(normalizeDays([5, 1, 1, 9, -1, 2.5])).toEqual([1, 5]);
    expect(normalizeDays(undefined)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(normalizeDays([])).toEqual([]);
  });
});

describe('schedule dials are stricter-only like the pacing dials', () => {
  const cur = normalizeSettings({ ...AUTO_APPROVE_DEFAULTS, activeDays: [1, 2, 3, 4, 5], checkEveryMinutes: 15 });

  it('defaults: every day, every minute (the tick rides a 1-minute cron since 2026-12-26), spread', () => {
    const d = normalizeSettings({});
    expect(d.activeDays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(d.checkEveryMinutes).toBe(1);
    expect(d.spreadEvenly).toBe(true);
  });

  it('adding a day, looking more often, or bunching the sends is loosening', () => {
    expect(loosens(cur, { activeDays: [1, 2, 3, 4, 5, 6] })).toBe(true);
    expect(loosens(cur, { checkEveryMinutes: 10 })).toBe(true);
    expect(loosens(cur, { spreadEvenly: false })).toBe(true);
    expect(loosens(cur, { activeDays: [1, 3, 5], checkEveryMinutes: 30, spreadEvenly: true })).toBe(false);
  });

  it('refuses a check interval out of range, and a bad weekday', () => {
    expect(AutoApproveUpdateSchema.safeParse({ checkEveryMinutes: 0 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ checkEveryMinutes: 7.5 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ checkEveryMinutes: 90 }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ activeDays: [7] }).success).toBe(false);
    expect(AutoApproveUpdateSchema.safeParse({ checkEveryMinutes: 30, activeDays: [1, 2] }).success).toBe(true);
    expect(normalizeSettings({ checkEveryMinutes: 2 }).checkEveryMinutes).toBe(2);
    expect(normalizeSettings({ checkEveryMinutes: 0 }).checkEveryMinutes).toBe(1);
  });
});
