/**
 * Stop guard R2 (trace 2.11, D4, D5): the pure catch-up plan for messages the kill switch held.
 */
import {
  planCatchUp, isValidPerHour, CatchUpRow, DEFAULT_CATCH_UP_PER_HOUR, MAX_CATCH_UP_PER_HOUR,
} from '../killSwitchCatchUp';

const NOW = new Date('2026-12-08T15:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const row = (id: string, over: Partial<CatchUpRow> = {}): CatchUpRow => ({
  id, campaignId: 'c1', originalScheduledFor: ago(1), eventCountdown: false, eventStartsAt: null, ...over,
});
const plan = (rows: CatchUpRow[], perHour = 30, maxAgeDays = 14) => planCatchUp(rows, { now: NOW, perHour, maxAgeDays });

describe('per_hour (D4)', () => {
  it('defaults to 30 and allows 1..120 integers only', () => {
    expect(DEFAULT_CATCH_UP_PER_HOUR).toBe(30);
    expect(MAX_CATCH_UP_PER_HOUR).toBe(120);
    expect([1, 30, 120].every(isValidPerHour)).toBe(true);
    expect([0, 121, 1.5, -1, NaN].some(isValidPerHour)).toBe(false);
  });
  it.each([0, 121, 2.5])('planCatchUp refuses perHour=%s', (p) => {
    expect(() => plan([row('a')], p)).toThrow(RangeError);
  });
});

describe('pacing', () => {
  it('100 rows at 30/h: slots 120 s apart, in original order, never in the past', () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(`r${String(i).padStart(3, '0')}`, { originalScheduledFor: ago(1 + (100 - i) / 1000) }));
    const out = plan([...rows].reverse());
    expect(out.map((d) => d.id)).toEqual(rows.map((r) => r.id));
    expect(out.every((d) => d.action === 'release')).toBe(true);
    out.forEach((d, i) => expect(d.slot.getTime()).toBe(NOW.getTime() + i * 120_000));
    expect(out.every((d) => d.slot.getTime() >= NOW.getTime())).toBe(true);
  });

  it('each campaign is paced on its own (both start now)', () => {
    const out = plan([row('a1'), row('a2', { originalScheduledFor: ago(0.5) }), row('b1', { campaignId: 'c2' }), row('n1', { campaignId: null })]);
    const at = (id: string) => out.find((d) => d.id === id)!.slot.getTime();
    expect([at('a1'), at('b1'), at('n1')]).toEqual([NOW.getTime(), NOW.getTime(), NOW.getTime()]);
    expect(at('a2')).toBe(NOW.getTime() + 120_000);
  });

  it.each([[1, 3_600_000], [120, 30_000]])('perHour %s gives %s ms between sends', (p, gap) => {
    const out = plan([row('a'), row('b', { originalScheduledFor: ago(0.5) })], p);
    expect(out[1].slot.getTime() - out[0].slot.getTime()).toBe(gap);
  });

  it('boundaries: no rows, one row', () => {
    expect(plan([])).toEqual([]);
    expect(plan([row('only')])).toEqual([{ id: 'only', action: 'release', slot: NOW }]);
  });
});

describe('the 14-day limit, from the ORIGINAL time', () => {
  it('15 days old -> expire; inside the limit -> release', () => {
    expect(plan([row('old', { originalScheduledFor: ago(15) })])[0].action).toBe('expire');
    expect(plan([row('ok', { originalScheduledFor: ago(13) })])[0].action).toBe('release');
  });

  it('13 days old but its paced slot lands past day 14 -> expire, and it uses no slot', () => {
    const rows = [row('first', { originalScheduledFor: ago(13.99) }), row('second', { originalScheduledFor: ago(13.985) }), row('third', { originalScheduledFor: ago(1) })];
    const out = plan(rows, 1); // 1 per hour: the second slot is NOW+1h, past 14 days for 'second'
    expect(out.map((d) => [d.id, d.action])).toEqual([['first', 'release'], ['second', 'expire'], ['third', 'release']]);
    expect(out[2].slot.getTime()).toBe(NOW.getTime() + 3_600_000);
  });

  it('maxAgeDays 0 (setting) disables expiry, as resolveMaxAgeDays does', () => {
    expect(plan([row('ancient', { originalScheduledFor: ago(400) })], 30, 0)[0].action).toBe('release');
  });
});

describe('never released before its original time (review fix 1)', () => {
  const ahead = (days: number) => new Date(NOW.getTime() + days * DAY);

  it('a drip due in 10 days keeps its own time', () => {
    expect(plan([row('drip10', { originalScheduledFor: ahead(10) })])).toEqual([{ id: 'drip10', action: 'release', slot: ahead(10) }]);
  });

  it('a T-1d countdown for an event 21 days out keeps its own time', () => {
    const out = plan([row('t1d', { eventCountdown: true, originalScheduledFor: ahead(20), eventStartsAt: ahead(21) })]);
    expect(out).toEqual([{ id: 't1d', action: 'release', slot: ahead(20) }]);
  });

  it("a lead's T-7d, T-1d and T-1h reminders stay spread out, not sent at once", () => {
    const ev = ahead(21);
    const out = plan([
      row('t7d', { eventCountdown: true, originalScheduledFor: ahead(14), eventStartsAt: ev }),
      row('t1d', { eventCountdown: true, originalScheduledFor: ahead(20), eventStartsAt: ev }),
      row('t1h', { eventCountdown: true, originalScheduledFor: new Date(ev.getTime() - 3_600_000), eventStartsAt: ev }),
    ]);
    expect(out.map((d) => d.slot.getTime())).toEqual([ahead(14).getTime(), ahead(20).getTime(), ev.getTime() - 3_600_000]);
  });

  it('mixed: past-due rows are paced from now; future rows keep their time and use no slot', () => {
    const out = plan([
      row('past1', { originalScheduledFor: ago(2) }),
      row('soon', { originalScheduledFor: new Date(NOW.getTime() + 60_000) }),
      row('past2', { originalScheduledFor: ago(1) }),
      row('later', { originalScheduledFor: ahead(3) }),
    ]);
    const at = (id: string) => out.find((d) => d.id === id)!.slot.getTime();
    expect([at('past1'), at('past2')]).toEqual([NOW.getTime(), NOW.getTime() + 120_000]);
    expect([at('soon'), at('later')]).toEqual([NOW.getTime() + 60_000, ahead(3).getTime()]);
    expect(out.every((d) => d.action === 'release')).toBe(true);
  });
});

describe('late event reminders (D5)', () => {
  it('a countdown whose event has started is dropped', () => {
    expect(plan([row('late', { eventCountdown: true, eventStartsAt: ago(0.1) })])[0].action).toBe('drop_late_event');
  });

  it('a countdown for a future event is released NOW, ahead of drips, not paced', () => {
    const out = plan([
      row('drip', { originalScheduledFor: ago(3) }),
      row('cd1', { eventCountdown: true, eventStartsAt: new Date(NOW.getTime() + DAY), originalScheduledFor: ago(1) }),
      row('cd2', { eventCountdown: true, eventStartsAt: new Date(NOW.getTime() + DAY), originalScheduledFor: ago(0.5) }),
    ]);
    expect(out.map((d) => d.id)).toEqual(['cd1', 'cd2', 'drip']);
    expect(out.every((d) => d.action === 'release' && d.slot.getTime() === NOW.getTime())).toBe(true);
  });

  it('other follow-ups (not countdowns) are released even if they mention an event time', () => {
    expect(plan([row('fu', { eventStartsAt: ago(1) })])[0].action).toBe('release');
  });
});
