import { centralClock, centralDateKey, centralDayBounds } from '../centralTime';

/**
 * The pacing rules are stated in Central time, so a wrong answer here is a message sent at the
 * wrong hour or a daily ceiling counted over the wrong day. Both DST transitions are covered
 * because both are real and both are the days a hardcoded offset gets wrong.
 */
describe('the Central clock', () => {
  it('reads an afternoon in CST correctly', () => {
    // 2026-12-04 18:40 UTC is 12:40 PM Central in winter (UTC-6).
    expect(centralClock(new Date('2026-12-04T18:40:00Z')))
      .toMatchObject({ year: 2026, month: 12, day: 4, hour: 12, minute: 40 });
  });

  it('reads an afternoon in CDT correctly, which is a different offset', () => {
    // 2026-07-04 18:40 UTC is 1:40 PM Central in summer (UTC-5). A module with a hardcoded -6
    // passes the test above and fails this one.
    expect(centralClock(new Date('2026-07-04T18:40:00Z')))
      .toMatchObject({ month: 7, day: 4, hour: 13, minute: 40 });
  });

  it('reads midnight as hour 0, not hour 24', () => {
    // en-US with hour12:false formats midnight as "24". Unhandled, every send in the 12 AM hour
    // would be read as hour 24 and judged against the wrong end of the send window.
    expect(centralClock(new Date('2026-12-04T06:30:00Z'))).toMatchObject({ day: 4, hour: 0, minute: 30 });
  });

  it('the Central date rolls over at Central midnight, not at UTC midnight', () => {
    // 05:30 UTC on the 5th is still 11:30 PM on the 4th in Chicago. A ceiling counted on the UTC
    // day would reset six hours early every single night.
    expect(centralDateKey(new Date('2026-12-05T05:30:00Z'))).toBe('2026-12-04');
    expect(centralDateKey(new Date('2026-12-05T06:30:00Z'))).toBe('2026-12-05');
  });
});

describe('the Central day, as a pair of UTC instants', () => {
  it('bounds an ordinary winter day', () => {
    const { start, end } = centralDayBounds(new Date('2026-12-04T18:40:00Z'));
    expect(start.toISOString()).toBe('2026-12-04T06:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-05T06:00:00.000Z');
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000);
  });

  it('bounds an ordinary summer day, at the other offset', () => {
    const { start, end } = centralDayBounds(new Date('2026-07-04T18:40:00Z'));
    expect(start.toISOString()).toBe('2026-07-04T05:00:00.000Z');
    expect(end.getTime() - start.getTime()).toBe(24 * 3600 * 1000);
  });

  it('the spring-forward day is 23 hours long, and says so', () => {
    // 2026-03-08. A ceiling that assumed 24 hours would keep counting into the next day.
    const { start, end } = centralDayBounds(new Date('2026-03-08T18:00:00Z'));
    expect(start.toISOString()).toBe('2026-03-08T06:00:00.000Z');
    expect((end.getTime() - start.getTime()) / 3600000).toBe(23);
  });

  it('the fall-back day is 25 hours long, and says so', () => {
    // 2026-11-01. The hour from 1 AM to 2 AM happens twice, and both halves belong to this day.
    const { start, end } = centralDayBounds(new Date('2026-11-01T18:00:00Z'));
    expect(start.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect((end.getTime() - start.getTime()) / 3600000).toBe(25);
  });

  it('every instant inside the day maps back to the same bounds', () => {
    // The property that matters for a per-day count: two sends in the same Central day must be
    // counted against the same window, whichever side of UTC midnight they fell on.
    const evening = centralDayBounds(new Date('2026-12-04T23:00:00Z'));
    const afterUtcMidnight = centralDayBounds(new Date('2026-12-05T02:00:00Z'));
    expect(afterUtcMidnight.start.toISOString()).toBe(evening.start.toISOString());
  });
});
