import { fridayBefore, isEventbriteLink, linkMissingNow } from '../nextEventLink';

/** WL9.3: when the "next event link missing" warning shows, and which links the setup field accepts. */
describe('fridayBefore', () => {
  it.each([
    ['2026-12-07', '2026-12-04'], // Monday air: the Friday 3 days earlier
    ['2026-12-11', '2026-12-04'], // a Friday air: the Friday a week earlier, never the same day
    ['2027-01-04', '2027-01-01'], // across a year boundary
  ])('%s -> %s', (air, fri) => expect(fridayBefore(air)).toBe(fri));
});

describe('linkMissingNow', () => {
  const row = { is_weekly_live: true, has_next_event_link: false, session_date: '2026-12-07' };
  it('is quiet before the Friday, warns from Friday through air day, and stops after', () => {
    expect(linkMissingNow(row, '2026-12-03')).toBe(false);
    expect(linkMissingNow(row, '2026-12-04')).toBe(true);
    expect(linkMissingNow(row, '2026-12-07')).toBe(true);
    expect(linkMissingNow(row, '2026-12-08')).toBe(false);
  });
  it('never warns for a class that has its link, is not a Weekly Live, or has no date', () => {
    expect(linkMissingNow({ ...row, has_next_event_link: true }, '2026-12-05')).toBe(false);
    expect(linkMissingNow({ ...row, is_weekly_live: false }, '2026-12-05')).toBe(false);
    expect(linkMissingNow({ ...row, session_date: null }, '2026-12-05')).toBe(false);
  });
});

describe('isEventbriteLink', () => {
  it.each(['https://www.eventbrite.com/e/1', ' https://eventbrite.com/e/1 ', 'https://events.eventbrite.com/x'])('accepts %s', (u) => expect(isEventbriteLink(u)).toBe(true));
  it.each(['http://www.eventbrite.com/e/1', 'https://eventbrite.com.evil.io/e/1', 'https://noteventbrite.com', 'eventbrite.com/e/1', ''])('refuses %s', (u) => expect(isEventbriteLink(u)).toBe(false));
});
