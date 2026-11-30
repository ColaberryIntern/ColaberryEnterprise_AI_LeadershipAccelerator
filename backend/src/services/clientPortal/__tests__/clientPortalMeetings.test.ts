/**
 * EP1.6 meeting booking with a mocked calendar: only offered times; nothing recorded the calendar did not
 * confirm; a lost response is adopted, not double-booked; one booking at a time; reschedule books first and
 * cancels the old event exactly once; calendar trouble is CalendarUnavailable (503), refusals keep their code.
 */
const mockAvail = jest.fn();
const mockFree = jest.fn();
const mockInsert = jest.fn();
const mockFind = jest.fn();
const mockCancel = jest.fn();
const mockQuery = jest.fn();
const mockMeetingFindOne = jest.fn();
const mockMeetingUpdate = jest.fn();
jest.mock('../../../config/database', () => ({ sequelize: { query: (...a: unknown[]) => mockQuery(...a) } }));
jest.mock('../../../models', () => ({
  ClientMeeting: { findOne: (...a: unknown[]) => mockMeetingFindOne(...a), update: (...a: unknown[]) => mockMeetingUpdate(...a) },
  Enrollment: { findByPk: async () => ({ get: (k: string) => ({ email: 'dana@client.test', full_name: 'Dana Reyes' } as Record<string, string>)[k] }) },
  EnterpriseIntake: {},
}));
jest.mock('../../../models/EnterpriseIntake', () => ({ __esModule: true, default: { update: jest.fn() } }));
jest.mock('../../calendarService', () => ({
  getAvailableSlots: (...a: unknown[]) => mockAvail(...a), isSlotFree: (...a: unknown[]) => mockFree(...a), insertCampusEvent: (...a: unknown[]) => mockInsert(...a),
  findEventsByPrivateProperty: (...a: unknown[]) => mockFind(...a), cancelCalendarEvent: (...a: unknown[]) => mockCancel(...a),
}));
jest.mock('../../calendarTarget', () => ({ defaultCalendar: () => ({ kind: 'default', ownerEmail: 'ali@colaberry.com', calendarId: 'primary' }) }));
jest.mock('../../settingsService', () => ({ getTestOverrides: async () => ({ enabled: false }) }));
jest.mock('../../enterpriseIntake/enterpriseIntakeService', () => ({ callable: jest.fn(), voiceConfigured: jest.fn() }));

/* eslint-disable import/first */
import { bookClientMeeting, rescheduleClientMeeting, meetingSlots, PORTAL_EVENT_KEY } from '../clientPortalMeetings';
import { ScheduleRefused, CalendarUnavailable } from '../../enterpriseIntake/enterpriseIntakeSchedule';
/* eslint-enable import/first */

const ORG = 'org-a';
const NOW = new Date('2026-12-01T15:00:00Z'); // Tue 9:00 CST
const START = '2026-12-03T16:00:00.000Z'; // Thu 10:00 CST, a business day after NOW
const EV = { eventId: 'ev-1', startTime: START, endTime: '2026-12-03T16:30:00.000Z', meetLink: 'https://meet/x', props: {}, created: '' };
const row = (v: Record<string, unknown>) => ({ get: (k: string) => v[k], update: jest.fn(async (c: Record<string, unknown>) => Object.assign(v, c)) });
const ROW = row({ id: 'm1', starts_at: START, ends_at: EV.endTime, link: EV.meetLink, calendar_event_id: 'ev-1', status: 'booked' });

beforeEach(() => {
  jest.clearAllMocks();
  mockFind.mockResolvedValue([]);
  mockFree.mockResolvedValue(true);
  mockInsert.mockResolvedValue(EV);
  mockQuery.mockResolvedValue([[], 1]);
  mockMeetingFindOne.mockResolvedValue(ROW);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

describe('EP1.6 booking', () => {
  it('books an offered time: event first (stable requestId, company tag, client and Ali invited), then the row', async () => {
    const b = await bookClientMeeting(ORG, 'e1', START, NOW);
    expect(b).toEqual({ id: 'm1', startsAt: START, endsAt: EV.endTime, link: 'https://meet/x' });
    const input = mockInsert.mock.calls[0][0];
    expect(input.requestId).toBe(`cp-${ORG}-${new Date(START).getTime()}`);
    expect(input.privateProps).toEqual({ [PORTAL_EVENT_KEY]: ORG });
    expect(input.attendees.map((a: { email: string }) => a.email)).toEqual(['dana@client.test', 'ali@colaberry.com']);
    expect(mockQuery.mock.calls[0][0]).toMatch(/ON CONFLICT \(calendar_event_id\) WHERE calendar_event_id IS NOT NULL DO NOTHING/);
    expect(mockInsert.mock.invocationCallOrder[0]).toBeLessThan(mockQuery.mock.invocationCallOrder[0]);
    expect(mockMeetingFindOne.mock.calls[0][0].where).toEqual({ org_id: ORG, calendar_event_id: 'ev-1' });
  });

  it('only offered times: wrong minute, weekend, too soon, beyond three weeks, garbage -> 400 before any calendar call', async () => {
    for (const bad of ['2026-12-03T16:10:00.000Z', '2026-12-05T16:00:00.000Z', '2026-12-01T18:00:00.000Z', '2027-01-20T16:00:00.000Z', 'not-a-date']) {
      await expect(bookClientMeeting(ORG, 'e1', bad, NOW)).rejects.toMatchObject({ code: 'not_offered', http: 400 });
    }
    expect(mockFind).not.toHaveBeenCalled();
  });

  it('a lost response is adopted (no second event); a taken slot is refused with nothing recorded', async () => {
    mockFind.mockResolvedValueOnce([EV]);
    await bookClientMeeting(ORG, 'e1', START, NOW);
    expect(mockInsert).not.toHaveBeenCalled();
    mockFree.mockResolvedValueOnce(false);
    await expect(bookClientMeeting(ORG, 'e1', START, NOW)).rejects.toMatchObject({ code: 'slot_taken' });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('calendar trouble becomes CalendarUnavailable and nothing is recorded', async () => {
    mockInsert.mockRejectedValueOnce(new Error('google 500'));
    await expect(bookClientMeeting(ORG, 'e1', START, NOW)).rejects.toBeInstanceOf(CalendarUnavailable);
    expect(mockQuery).not.toHaveBeenCalled();
    mockAvail.mockRejectedValueOnce(new Error('down'));
    await expect(meetingSlots(ORG, NOW)).rejects.toBeInstanceOf(CalendarUnavailable);
  });

  it('one booking at a time per company', async () => {
    let release: (v: unknown) => void = () => undefined;
    mockFind.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const first = bookClientMeeting(ORG, 'e1', START, NOW);
    await expect(bookClientMeeting(ORG, 'e1', START, NOW)).rejects.toMatchObject({ code: 'busy' });
    release([]);
    await expect(first).resolves.toMatchObject({ id: 'm1' });
  });
});

describe('EP1.6 reschedule', () => {
  const NEW = '2026-12-04T16:00:00.000Z';
  const OLD = row({ id: 'm-old', starts_at: START, ends_at: EV.endTime, calendar_event_id: 'ev-old', status: 'booked' });

  it('books the new time first, then flips the old row once and cancels its event', async () => {
    mockMeetingFindOne.mockResolvedValueOnce(OLD).mockResolvedValueOnce(row({ id: 'm-new', starts_at: NEW, ends_at: NEW, link: null }));
    mockInsert.mockResolvedValueOnce({ ...EV, eventId: 'ev-new', startTime: NEW });
    mockMeetingUpdate.mockResolvedValueOnce([1]);
    mockCancel.mockResolvedValueOnce(undefined);
    const b = await rescheduleClientMeeting(ORG, 'e1', 'm-old', NEW, NOW);
    expect(b.id).toBe('m-new');
    expect(mockMeetingFindOne.mock.calls[0][0].where).toEqual({ id: 'm-old', org_id: ORG, client_visible: true, status: 'booked' });
    expect(mockMeetingUpdate.mock.calls[0][1].where).toEqual({ id: 'm-old', org_id: ORG, status: 'booked' });
    expect(mockInsert.mock.invocationCallOrder[0]).toBeLessThan(mockMeetingUpdate.mock.invocationCallOrder[0]);
    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(mockCancel.mock.calls[0][0]).toBe('ev-old');
  });

  it('if another request already flipped the old row, its event is not cancelled again', async () => {
    mockMeetingFindOne.mockResolvedValueOnce(OLD).mockResolvedValueOnce(ROW);
    mockMeetingUpdate.mockResolvedValueOnce([0]);
    await rescheduleClientMeeting(ORG, 'e1', 'm-old', NEW, NOW);
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('a failed cancel is logged and the new booking stands', async () => {
    mockMeetingFindOne.mockResolvedValueOnce(OLD).mockResolvedValueOnce(ROW);
    mockMeetingUpdate.mockResolvedValueOnce([1]);
    mockCancel.mockRejectedValueOnce(new Error('google 500'));
    await expect(rescheduleClientMeeting(ORG, 'e1', 'm-old', NEW, NOW)).resolves.toMatchObject({ id: 'm1' });
  });

  it('another company\'s or a cancelled meeting is 404; the same time is 400; nothing is booked', async () => {
    mockMeetingFindOne.mockResolvedValueOnce(null);
    await expect(rescheduleClientMeeting(ORG, 'e1', 'm-x', NEW, NOW)).rejects.toMatchObject({ code: 'not_found', http: 404 });
    mockMeetingFindOne.mockResolvedValueOnce(OLD);
    await expect(rescheduleClientMeeting(ORG, 'e1', 'm-old', START, NOW)).rejects.toBeInstanceOf(ScheduleRefused);
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('a meeting that is already over cannot be moved (its recap stays in Past)', async () => {
    mockMeetingFindOne.mockResolvedValueOnce(row({ id: 'm-past', starts_at: '2026-11-24T16:00:00.000Z', ends_at: '2026-11-24T16:30:00.000Z', calendar_event_id: 'ev-p', status: 'booked' }));
    await expect(rescheduleClientMeeting(ORG, 'e1', 'm-past', NEW, NOW)).rejects.toMatchObject({ code: 'past', http: 400 });
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe('EP1.6 verifier edge case: rebooking a time whose old row was marked moved', () => {
  it('the adopted live event revives its row as booked, so the client sees the meeting they were told about', async () => {
    const moved = row({ id: 'm1', starts_at: START, ends_at: EV.endTime, link: null, calendar_event_id: 'ev-1', status: 'cancelled' });
    mockFind.mockResolvedValueOnce([EV]);
    mockMeetingFindOne.mockResolvedValueOnce(moved);
    await bookClientMeeting(ORG, 'e1', START, NOW);
    expect(moved.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'booked' }));
  });
});
