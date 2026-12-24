import { centralYmd, holidayOn, staleHolidayGreeting, withHolidayGreeting } from '../holidayGreeting';

const BODY = '<p>Hi Alekhya,</p><p>Your next step is ready.</p>';

describe('holiday greeting (Ali, 2026-12-24: "include a Merry Xmas for the holidays or any other holiday")', () => {
  it('knows each holiday on its own Chicago days, including the moving ones', () => {
    expect(holidayOn('2026-12-24')?.greeting).toBe('Merry Christmas');
    expect(holidayOn('2026-12-25')?.greeting).toBe('Merry Christmas');
    expect(holidayOn('2026-12-31')?.greeting).toBe('Happy New Year');
    expect(holidayOn('2027-01-01')?.greeting).toBe('Happy New Year');
    expect(holidayOn('2026-11-26')?.greeting).toBe('Happy Thanksgiving'); // 4th Thursday
    expect(holidayOn('2027-11-25')?.greeting).toBe('Happy Thanksgiving');
    expect(holidayOn('2026-09-07')?.greeting).toBe('Happy Labor Day'); // 1st Monday
    expect(holidayOn('2026-07-04')?.greeting).toBe('Happy Fourth of July');
    expect(holidayOn('2026-12-26')).toBeNull();
    expect(holidayOn('2026-11-19')).toBeNull();
    expect(holidayOn('not a date')).toBeNull();
  });

  it('adds one closing line on a holiday, none on other days, and never twice', () => {
    expect(withHolidayGreeting(BODY, '2026-12-25')).toBe(`${BODY}<p>Merry Christmas from all of us at Colaberry.</p>`);
    expect(withHolidayGreeting(BODY, '2026-12-26')).toBe(BODY);
    const already = '<p>Hi,</p><p>Merry Christmas, and see you soon.</p>';
    expect(withHolidayGreeting(already, '2026-12-25')).toBe(already);
    expect(withHolidayGreeting(BODY, '2026-12-25')).not.toContain('!');
  });

  it('reads the day on the Chicago calendar', () => {
    // 11:30 PM Dec 24 in Chicago is already Dec 25 in UTC.
    expect(centralYmd(new Date('2026-12-25T05:30:00Z'))).toBe('2026-12-24');
  });

  it('calls a greeting stale on any day but its own', () => {
    const xmas = withHolidayGreeting(BODY, '2026-12-25');
    expect(staleHolidayGreeting(xmas, '2026-12-25')).toBeNull();
    expect(staleHolidayGreeting(xmas, '2026-12-26')).toBe('merry christmas');
    expect(staleHolidayGreeting(withHolidayGreeting(BODY, '2026-12-31'), '2026-12-30')).toBe('happy new year');
    expect(staleHolidayGreeting(BODY, '2026-12-26')).toBeNull();
    // The Dec 28 event's title names Christmas but is no greeting.
    expect(staleHolidayGreeting('<p>Last-Minute Christmas Shopping, Done in One Hour</p>', '2026-12-27')).toBeNull();
  });
});
