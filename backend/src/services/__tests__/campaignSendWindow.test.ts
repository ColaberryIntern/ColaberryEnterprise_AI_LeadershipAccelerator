/**
 * Send-window predicates.
 *
 * These gained a second caller when the campaign watchdog started using them to
 * decide whether "0 sends right now" is a fault or the expected overnight quiet
 * period. The watchdog previously alerted every cycle, all night, every night,
 * about campaigns that were behaving correctly — so the boundary behaviour here
 * is what decides whether that alert is signal or noise.
 */
import {
  isWithinScheduleWindow,
  isWithinSendWindow,
  isCampaignWithinSendWindow,
  getCampaignSettingsFromRecord,
  isNoSendDate,
} from '../campaignSendWindow';

/** Freeze the clock at a specific UTC instant so timezone maths is deterministic. */
function atUtc(iso: string, fn: () => void): void {
  jest.useFakeTimers().setSystemTime(new Date(iso));
  try {
    fn();
  } finally {
    jest.useRealTimers();
  }
}

const CT = 'America/Chicago';
const WEEKDAYS = [1, 2, 3, 4, 5];

describe('isWithinScheduleWindow', () => {
  it('is inside the window mid-morning on a weekday', () => {
    // 2026-08-13 is a Thursday. 15:00Z = 10:00 CDT.
    atUtc('2026-08-13T15:00:00Z', () => {
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(true);
    });
  });

  it('is outside the window overnight — the case that caused the nightly false alarm', () => {
    // 05:00Z = 00:00 CDT, the middle of the quiet period.
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(false);
    });
  });

  it('is outside the window at the weekend even during business hours', () => {
    // 2026-08-15 is a Saturday. 15:00Z = 10:00 CDT.
    atUtc('2026-08-15T15:00:00Z', () => {
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(false);
    });
  });

  it('includes both boundaries rather than excluding them', () => {
    atUtc('2026-08-13T13:00:00Z', () => { // 08:00 CDT exactly
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(true);
    });
    atUtc('2026-08-13T22:00:00Z', () => { // 17:00 CDT exactly
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(true);
    });
  });

  it('is outside one minute past the close', () => {
    atUtc('2026-08-13T22:01:00Z', () => { // 17:01 CDT
      expect(isWithinScheduleWindow(CT, '08:00', '17:00', WEEKDAYS)).toBe(false);
    });
  });

  it('fails open on a malformed timezone so a config typo cannot halt all sending', () => {
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isWithinScheduleWindow('Not/AZone', '08:00', '17:00', WEEKDAYS)).toBe(true);
    });
  });
});

describe('isWithinSendWindow defaults', () => {
  it('defaults to 08:00-17:00 CT Mon-Fri when nothing is configured', () => {
    atUtc('2026-08-13T15:00:00Z', () => {
      expect(isWithinSendWindow({})).toBe(true);
    });
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isWithinSendWindow({})).toBe(false);
    });
  });

  it('honours a per-campaign override rather than the default', () => {
    // 05:00Z = 00:00 CDT — outside the default, inside a 24h override.
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isWithinSendWindow({
        send_time_start: '00:00',
        send_time_end: '23:59',
        send_active_days: [0, 1, 2, 3, 4, 5, 6],
      })).toBe(true);
    });
  });

  it('falls back to call_timezone when send_timezone is absent', () => {
    atUtc('2026-08-13T15:00:00Z', () => {
      expect(isWithinSendWindow({ call_timezone: 'UTC' })).toBe(true); // 15:00 UTC
      expect(isWithinSendWindow({ call_timezone: 'Asia/Tokyo' })).toBe(false); // 00:00 JST
    });
  });
});

describe('isCampaignWithinSendWindow', () => {
  it('reads the window off the campaign record', () => {
    atUtc('2026-08-13T15:00:00Z', () => {
      expect(isCampaignWithinSendWindow({ settings: {} })).toBe(true);
    });
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isCampaignWithinSendWindow({ settings: {} })).toBe(false);
    });
  });

  it('treats a campaign with no settings at all as using the defaults', () => {
    atUtc('2026-08-14T05:00:00Z', () => {
      expect(isCampaignWithinSendWindow({})).toBe(false);
    });
  });

  it('keeps campaign settings layered over defaults, not replacing them', () => {
    const merged = getCampaignSettingsFromRecord({ settings: { send_time_end: '21:00' } });
    expect(merged.send_time_end).toBe('21:00');
    expect(merged.call_timezone).toBe('America/Chicago'); // default survives
  });
});

describe('no_send_dates (2026-12-09: no campaign email on Christmas or New Year)', () => {
  const RC = { send_timezone: CT, send_time_start: '09:00', send_time_end: '16:00', send_active_days: WEEKDAYS,
    no_send_dates: ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'] };

  it('a listed date is outside the window all day, in the campaign time zone', () => {
    // Fri Dec 25 2026, 10:00 AM CT = 16:00 UTC: a weekday, inside the hours, but a no-send date.
    atUtc('2026-12-25T16:00:00Z', () => expect(isWithinSendWindow(RC)).toBe(false));
    // Thu Dec 24, 9:30 AM CT.
    atUtc('2026-12-24T15:30:00Z', () => expect(isWithinSendWindow(RC)).toBe(false));
  });

  it('the next weekday sends normally (the deferred emails go out then)', () => {
    // Mon Dec 28 2026, 10:00 AM CT.
    atUtc('2026-12-28T16:00:00Z', () => expect(isWithinSendWindow(RC)).toBe(true));
    // Wed Dec 23, 3:00 PM CT: the day before is not blocked.
    atUtc('2026-12-23T21:00:00Z', () => expect(isWithinSendWindow(RC)).toBe(true));
  });

  it('uses the campaign day, not the UTC day', () => {
    // Thu Dec 31 2026 at 11:30 PM CT is already Jan 1 in UTC; the CT date (Dec 31) decides.
    expect(isNoSendDate(RC, new Date('2027-01-01T05:30:00Z'))).toBe(true);
    // Wed Dec 23 at 7 PM CT is Dec 24 in UTC, but Dec 23 in CT: not a no-send date.
    expect(isNoSendDate(RC, new Date('2026-12-24T01:00:00Z'))).toBe(false);
  });

  it('missing, empty or malformed lists change nothing', () => {
    const at = new Date('2026-12-25T16:00:00Z');
    expect(isNoSendDate({}, at)).toBe(false);
    expect(isNoSendDate({ no_send_dates: [] }, at)).toBe(false);
    expect(isNoSendDate({ no_send_dates: 'x' }, at)).toBe(false);
    expect(isNoSendDate({ no_send_dates: [42, null, '12/25/2026'] }, at)).toBe(false);
    expect(isNoSendDate({ send_timezone: 'Not/AZone', no_send_dates: ['2026-12-25'] }, at)).toBe(false);
    // A campaign without the setting still sends on Dec 25 if it is in its window (unchanged behavior).
    atUtc('2026-12-25T16:00:00Z', () => expect(isWithinSendWindow({ ...RC, no_send_dates: undefined })).toBe(true));
  });

  it('idempotent: asking twice gives the same answer', () => {
    const at = new Date('2026-12-25T16:00:00Z');
    expect(isNoSendDate(RC, at)).toBe(isNoSendDate(RC, at));
  });
});
