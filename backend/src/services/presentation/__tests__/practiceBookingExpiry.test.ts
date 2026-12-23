import { PRACTICE_BOOKING_GRACE_MS, practiceBookingExpired } from '../practiceBookingExpiry';

/** RND-42 (CC-20261222-r7k2): the pure expiry rule, boundaries included. */
describe('practiceBookingExpired', () => {
  const END = Date.parse('2026-11-04T19:30:00Z');
  const b = { start_at: new Date('2026-11-04T19:00:00Z'), end_at: new Date(END) };

  it('is false up to and including exactly one day after the end', () => {
    expect(practiceBookingExpired(b, END)).toBe(false);
    expect(practiceBookingExpired(b, END + PRACTICE_BOOKING_GRACE_MS)).toBe(false);
  });

  it('is true one millisecond past the day', () => {
    expect(practiceBookingExpired(b, END + PRACTICE_BOOKING_GRACE_MS + 1)).toBe(true);
  });

  it('falls back to the start when no end is stored', () => {
    const start = Date.parse('2026-11-04T19:00:00Z');
    expect(practiceBookingExpired({ start_at: new Date(start) }, start + PRACTICE_BOOKING_GRACE_MS + 1)).toBe(true);
  });

  it('never expires a booking with no time, a garbage time, or no booking at all', () => {
    expect(practiceBookingExpired({}, Date.now())).toBe(false);
    expect(practiceBookingExpired({ end_at: 'not a date' }, Date.now())).toBe(false);
    expect(practiceBookingExpired(null)).toBe(false);
  });

  it('accepts ISO strings as well as Dates', () => {
    expect(practiceBookingExpired({ end_at: '2026-11-04T19:30:00Z' }, END + PRACTICE_BOOKING_GRACE_MS + 1)).toBe(true);
  });
});
