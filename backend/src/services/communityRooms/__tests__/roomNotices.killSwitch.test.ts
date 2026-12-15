/**
 * Stop guard R4: automated room notices are not posted while the kill switch is
 * on or unreadable, and they are dropped (never queued for after the stop).
 *  - RSVP "starting soon" reminder (outbox handler): returns, so the outbox marks
 *    the event processed; no retry, no late reminder.
 *  - Waitlist promotion: the promotion itself (a record) still happens; only the
 *    notice is skipped.
 *  - Class-live QR notice (plan D15: automated): not posted.
 */
const mockPost = jest.fn();
const mockBookingFind = jest.fn();
const mockAttendeeCount = jest.fn();
const mockAttendeeFindOne = jest.fn();
const mockEmit = jest.fn();
const mockMember = jest.fn();
const mockRoomFindOne = jest.fn();
const mockKit = jest.fn();

jest.mock('../roomMessageService', () => ({ postSystemMessage: (...a: unknown[]) => mockPost(...a) }));
jest.mock('../../../models/RoomBooking', () => ({ __esModule: true, default: { findByPk: (...a: unknown[]) => mockBookingFind(...a), findAll: jest.fn() } }));
jest.mock('../../../models/RoomBookingAttendee', () => ({ __esModule: true, default: { count: (...a: unknown[]) => mockAttendeeCount(...a), findOne: (...a: unknown[]) => mockAttendeeFindOne(...a) } }));
jest.mock('../../../models/RoomOutboxEvent', () => ({ __esModule: true, default: {} }));
jest.mock('../roomOutboxService', () => ({ emitRoomEvent: (...a: unknown[]) => mockEmit(...a) }));
jest.mock('../../communityService', () => ({ getOrCreateMember: (...a: unknown[]) => mockMember(...a) }));
jest.mock('../meetingProvider', () => ({ getMeetingProvider: jest.fn() }));
jest.mock('../roomShared', () => ({ log: jest.fn() }));
jest.mock('../../../models', () => ({ CommunityRoom: { findOne: (...a: unknown[]) => mockRoomFindOne(...a) }, LiveSession: {} }));
jest.mock('../../sessionKitService', () => ({ buildSessionKit: (...a: unknown[]) => mockKit(...a) }));
jest.mock('../../automatedSendStop', () => require('../../__tests__/helpers/automatedSendStopDouble').automatedSendStopModule());

import { stopDouble, ON, UNREADABLE } from '../../__tests__/helpers/automatedSendStopDouble';
import { handleRoomEvent } from '../roomOutboxHandlers';
import { promoteWaitlist } from '../roomReminderService';
import { postLiveClassQrToRoom } from '../../liveClassQrService';
import { ROOM_EVENTS } from '../roomEvents';

const BOOKING = { id: 'b1', room_id: 'r1', title: 'Office hours', state: 'scheduled', capacity: 1 };
const reminderEvent = { event_type: ROOM_EVENTS.SessionStartingSoon, aggregate_id: 'b1', payload: { window: '1h' } } as never;
const waitlisted = () => ({ id: 'att-1', enrollment_id: 'e1', update: jest.fn().mockResolvedValue(undefined) });

beforeEach(() => {
  jest.clearAllMocks();
  stopDouble.reset();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockBookingFind.mockResolvedValue(BOOKING);
  mockPost.mockResolvedValue(undefined);
  mockEmit.mockResolvedValue(undefined);
  mockMember.mockResolvedValue({ display_name: 'Sam' });
  mockRoomFindOne.mockResolvedValue({ id: 'room-9' });
  mockKit.mockResolvedValue({ checkin_url: 'https://example.test/checkin' });
});
afterEach(() => jest.restoreAllMocks());

describe.each([['on', ON], ['unreadable', UNREADABLE]])('switch %s', (_l, verdict) => {
  beforeEach(() => stopDouble.always(verdict));

  it('RSVP reminder: not posted, handler returns (event processed, no retry)', async () => {
    await expect(handleRoomEvent(reminderEvent)).resolves.toBeUndefined();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('waitlist: the attendee is still promoted, the notice is not posted', async () => {
    const att = waitlisted();
    mockAttendeeCount.mockResolvedValueOnce(0).mockResolvedValue(1);
    mockAttendeeFindOne.mockResolvedValueOnce(att).mockResolvedValue(null);
    expect(await promoteWaitlist('b1')).toBe(1);
    expect(att.update).toHaveBeenCalledWith({ rsvp_state: 'going', waitlist_position: null });
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('class-live QR: not posted', async () => {
    await postLiveClassQrToRoom({ id: 's1' } as never);
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockRoomFindOne).not.toHaveBeenCalled();
  });
});

describe('switch off (control)', () => {
  it('all three notices post', async () => {
    await handleRoomEvent(reminderEvent);
    const att = waitlisted();
    mockAttendeeCount.mockResolvedValueOnce(0).mockResolvedValue(1);
    mockAttendeeFindOne.mockResolvedValueOnce(att).mockResolvedValue(null);
    await promoteWaitlist('b1');
    await postLiveClassQrToRoom({ id: 's1' } as never);
    expect(mockPost).toHaveBeenCalledTimes(3);
  });
});
