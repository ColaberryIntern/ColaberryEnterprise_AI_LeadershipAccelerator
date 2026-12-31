import { clockIn, officeStatus, parseOfficeHours } from '../officeHours';
import { clockLine, TIME_ZONE } from '../packDemoPrompt';
import { acceptSummary, toText } from '../packSummary';
import { draftPack } from './memoryPackWorld';

/**
 * The three defects the insurance pack's first acceptance run found (2026-12-30, 55 of 59 checks):
 *  1. at 9 PM the model never said the office was closed (it was asked to compare the clock with the hours itself);
 *  2. a summary with drivers or vehicles given as an array was thrown away whole;
 *  3. the line and the callback time came back in their own slots, so required intake fields read as missing.
 */
const NINE_PM_MON = new Date('2027-01-12T03:00:00.000Z'); // Monday 9:00 PM Central (UTC-6)
const TEN_AM_MON = new Date('2027-01-11T16:00:00.000Z'); // Monday 10:00 AM Central
const NOON_SAT = new Date('2027-01-16T18:00:00.000Z'); // Saturday 12:00 PM Central
const NOON_SUN = new Date('2027-01-17T18:00:00.000Z'); // Sunday 12:00 PM Central

describe('officeStatus', () => {
  it('reads the common shapes and answers open or closed', () => {
    for (const hours of ['Mon to Fri 9 to 5', 'Mon-Fri 9am-5pm', 'Monday through Friday 8:30 AM - 5:30 PM', 'Weekdays 9-5', '9am-5pm Mon-Fri', 'M-F 9-5pm']) {
      expect([hours, officeStatus(hours, TEN_AM_MON, TIME_ZONE)]).toEqual([hours, 'open']);
      expect([hours, officeStatus(hours, NINE_PM_MON, TIME_ZONE)]).toEqual([hours, 'closed']);
      expect([hours, officeStatus(hours, NOON_SAT, TIME_ZONE)]).toEqual([hours, 'closed']);
    }
  });

  it('handles several segments and a closing time read without am/pm', () => {
    expect(officeStatus('Mon-Fri 9-5, Sat 10-2', NOON_SAT, TIME_ZONE)).toBe('open');
    expect(officeStatus('Mon-Fri 9-5, Sat 10-2', NOON_SUN, TIME_ZONE)).toBe('closed');
    expect(parseOfficeHours('Mon-Fri 9 to 5')[0]).toMatchObject({ open: 540, close: 1020 });
    expect(parseOfficeHours('Sat 1-5pm')[0]).toMatchObject({ open: 780, close: 1020 });
    expect(parseOfficeHours('Daily 12 to 4')[0]).toMatchObject({ open: 720, close: 960 });
  });

  it('falls back to a conservative clock rule when the hours are unknown or unreadable', () => {
    for (const hours of [null, '', 'by appointment']) {
      expect(officeStatus(hours, NINE_PM_MON, TIME_ZONE)).toBe('closed');
      expect(officeStatus(hours, NOON_SUN, TIME_ZONE)).toBe('closed');
      expect(officeStatus(hours, TEN_AM_MON, TIME_ZONE)).toBe('unknown');
    }
  });

  it('reads the clock in Central time across the date line', () => {
    expect(clockIn(NINE_PM_MON, TIME_ZONE)).toEqual({ day: 1, minute: 21 * 60 });
  });
});

describe('clockLine', () => {
  it('states the answer instead of asking the model to compare', () => {
    expect(clockLine('Mon to Fri 9 to 5', NINE_PM_MON)).toMatch(/CLOSED right now.*first reply/);
    expect(clockLine('Mon to Fri 9 to 5', TEN_AM_MON)).toMatch(/open right now/);
    expect(clockLine(null, TEN_AM_MON)).toMatch(/Compare that with the office hours/);
  });
  it('is the same for the same inputs (idempotent, pure)', () => {
    expect(clockLine('Mon-Fri 9am-5pm', NINE_PM_MON)).toBe(clockLine('Mon-Fri 9am-5pm', NINE_PM_MON));
  });
});

describe('summary fixes', () => {
  const pack = draftPack();
  const raw = (o: Record<string, unknown>) => JSON.stringify({ line: 'auto', fields: {}, callback: null, notes: null, urgent: false, ...o });

  it('flattens arrays and objects instead of discarding the summary', () => {
    expect(toText([{ name: 'Pat Example', dob: 'March 4 1980' }, { name: 'Lee Example', dob: 'May 6 1982' }])).toBe('Pat Example March 4 1980; Lee Example May 6 1982');
    expect(toText(2)).toBe('2');
    expect(toText([])).toBeNull();
    const s = acceptSummary(raw({ fields: { drivers: [{ name: 'Pat' }, { name: 'Lee' }], vehicles: [{ year: '2019', make: 'Honda' }] } }), pack);
    expect(s).not.toBeNull();
    expect(s!.rows.find((r) => r.key === 'drivers')?.value).toBe('Pat; Lee');
    expect(s!.rows.find((r) => r.key === 'vehicles')?.value).toBe('2019 Honda');
  });

  it('fills the line and callback fields from their own slots, and reads a value keyed by label', () => {
    const s = acceptSummary(raw({ callback: 'tomorrow 2 PM' }), pack)!;
    const value = (key: string) => s.rows.find((r) => r.key === key)?.value;
    expect(value('line')).toBe('Auto');
    const byLabel = acceptSummary(raw({ fields: { 'line of business': 'auto, two cars' } }), pack)!;
    expect(byLabel.rows.find((r) => r.key === 'line')?.value).toBe('auto, two cars');
    expect(value('callback_time')).toBe('tomorrow 2 PM');
    expect(s.missing_required).not.toContain('line of business');
    expect(s.missing_required).not.toContain('best callback time');
  });

  it('still drops a price or an SSN shape after flattening', () => {
    const s = acceptSummary(raw({ fields: { name: ['Pat', '123-45-6789'], phone: { a: '$500' } } }), pack)!;
    expect(s.rows.find((r) => r.key === 'name')?.value).toBeNull();
    expect(s.rows.find((r) => r.key === 'phone')?.value).toBeNull();
  });

  it('still refuses a reply that is not JSON or has the wrong shape', () => {
    expect(acceptSummary('not json', pack)).toBeNull();
    expect(acceptSummary(JSON.stringify({ line: 'auto' }), pack)).toBeNull();
  });
});
