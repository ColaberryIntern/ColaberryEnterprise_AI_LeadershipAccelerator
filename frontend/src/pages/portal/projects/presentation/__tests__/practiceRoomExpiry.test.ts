import { hasUsableRoom, type PracticeSession } from '../presentationApi';
import { PRACTICE_ROOM_GRACE_MS, isExpiredUnusedRoom, isPastRoom } from '../practiceRoomExpiry';

/** RND-42 (CC-20261222-r7k2): the panel's second line of defense mirrors the server's expiry rule. */
const END = Date.parse('2026-11-04T19:30:00Z');
const session = (over: Partial<PracticeSession> = {}): PracticeSession => ({
  attemptId: 'a1', attemptNo: 1, mode: 'practice_solo', attemptState: 'scheduled', recordingState: 'expected',
  bookingId: 'b1', roomId: 'r1', title: 'Practice', startAt: '2026-11-04T19:00:00Z', endAt: '2026-11-04T19:30:00Z',
  timezone: 'America/Chicago', bookingState: 'scheduled', meetingReady: true, recordingPolicy: 'always', ...over,
});

describe('RND-42: an expired practice room', () => {
  it('a room over a day past with no take is not usable, so the booking form shows', () => {
    expect(hasUsableRoom(session(), END + PRACTICE_ROOM_GRACE_MS + 1)).toBe(false);
  });

  it('the same room within its day is still usable', () => {
    expect(hasUsableRoom(session(), END + PRACTICE_ROOM_GRACE_MS)).toBe(true);
  });

  it('a past room with a take stays, so the take is never hidden', () => {
    const withTake = session({ recordings: [{ id: 't1', partNo: 1, playbackUrl: '/x' }] });
    expect(hasUsableRoom(withTake, END + 10 * PRACTICE_ROOM_GRACE_MS)).toBe(true);
  });

  it('isPastRoom is true past the day whether or not a take exists, and never on bad data', () => {
    expect(isPastRoom({ startAt: null, endAt: '2026-11-04T19:30:00Z' }, END + PRACTICE_ROOM_GRACE_MS + 1)).toBe(true);
    expect(isPastRoom({ startAt: null, endAt: '2026-11-04T19:30:00Z' }, END + PRACTICE_ROOM_GRACE_MS)).toBe(false);
    expect(isPastRoom({ startAt: null, endAt: 'garbage' }, Date.now())).toBe(false);
  });

  it('falls back to the start time, and never expires a room with no time', () => {
    expect(isExpiredUnusedRoom({ startAt: '2026-11-04T19:00:00Z', endAt: null }, END + PRACTICE_ROOM_GRACE_MS + 1)).toBe(true);
    expect(isExpiredUnusedRoom({ startAt: null, endAt: null }, Date.now())).toBe(false);
  });
});
