jest.mock('../../projects/projectReadService', () => ({ getOwnedProjectTree: jest.fn() }));
jest.mock('../../../models/PresentationAssignment', () => ({
  __esModule: true,
  default: { findOne: jest.fn() },
}));
jest.mock('../../../models/PresentationAttempt', () => ({
  __esModule: true,
  default: { findAll: jest.fn(), findOne: jest.fn(), findByPk: jest.fn(), create: jest.fn() },
}));
jest.mock('../../../models/RoomBooking', () => ({
  __esModule: true,
  default: { findByPk: jest.fn(), findOne: jest.fn() },
  // The real predicate, not a stub: these tests turn on which booking states count
  // as a room you can still use, so faking it would test nothing.
  isDeadBooking: (b: { state?: string | null } | null | undefined) =>
    !b || ['cancelled', 'removed', 'rejected'].includes(String(b.state ?? '')),
}));
jest.mock('../presentationCapacityService', () => ({
  reserveSlot: jest.fn(),
  releaseSlot: jest.fn(),
  releaseSlotsForAttempt: jest.fn(),
}));
jest.mock('../../communityRooms/roomBookingService', () => ({ createBooking: jest.fn() }));

import { getOwnedProjectTree } from '../../projects/projectReadService';
import PresentationAssignment from '../../../models/PresentationAssignment';
import PresentationAttempt from '../../../models/PresentationAttempt';
import RoomBooking from '../../../models/RoomBooking';
import { reserveSlot, releaseSlot, releaseSlotsForAttempt } from '../presentationCapacityService';
import { createBooking } from '../../communityRooms/roomBookingService';
import { startPracticeAttempt, abandonPracticeAttempt } from '../presentationPracticeService';

const mockTree = getOwnedProjectTree as unknown as jest.Mock;
const assignments = PresentationAssignment as unknown as { findOne: jest.Mock };
const attempts = PresentationAttempt as unknown as {
  findAll: jest.Mock; findOne: jest.Mock; findByPk: jest.Mock; create: jest.Mock;
};
const bookings = RoomBooking as unknown as { findByPk: jest.Mock; findOne: jest.Mock };
const reserve = reserveSlot as unknown as jest.Mock;
const release = releaseSlot as unknown as jest.Mock;
const releaseForAttempt = releaseSlotsForAttempt as unknown as jest.Mock;
const book = createBooking as unknown as jest.Mock;

const START = new Date('2026-11-04T19:00:00Z');
const END = new Date('2026-11-04T19:30:00Z');

function attemptRow(over: Record<string, unknown> = {}) {
  const r: Record<string, unknown> = {
    id: 'at1', assignment_id: 'as1', attempt_no: 1, mode: 'practice_solo',
    booking_id: null, room_id: null, attempt_state: 'draft', recording_state: 'expected',
    ended_at: null, ...over,
  };
  (r as any).update = jest.fn(async (p: Record<string, unknown>) => { Object.assign(r, p); return r; });
  return r;
}

const uniqueViolation = () =>
  Object.assign(new Error('duplicate key value violates unique constraint "presentation_attempts_unique_try"'),
    { parent: { code: '23505' } });

const input = (over: Record<string, unknown> = {}) => ({
  enrollmentId: 'e1', projectId: 'p1', storyId: 'PREP-4',
  startAt: START, endAt: END, ...over,
}) as any;

// RND-42: these fixtures are dated 2026-11-04 and describe a room that is still current.
// A room more than a day past now counts as expired, so "now" is pinned to the fixture day.
const FIXTURE_NOW = Date.parse('2026-11-04T18:00:00Z');
let nowSpy: jest.SpyInstance;
beforeEach(() => { nowSpy = jest.spyOn(Date, 'now').mockReturnValue(FIXTURE_NOW); });
afterEach(() => { nowSpy.mockRestore(); });

beforeEach(() => {
  jest.clearAllMocks();
  mockTree.mockResolvedValue({ id: 'p1', name: 'Load Intake Agent', lists: [] });
  assignments.findOne.mockResolvedValue({ id: 'as1', project_id: 'p1', story_id: 'PREP-4' });
  attempts.findAll.mockResolvedValue([]);
  attempts.create.mockImplementation(async (v: Record<string, unknown>) => attemptRow(v));
  reserve.mockResolvedValue({ ok: true, reservationId: 'res1', startAt: START, endAt: END });
  book.mockResolvedValue({ id: 'b1', room_id: 'r1', title: 'Practice: Load Intake Agent', meeting_link: null, state: 'scheduled', related_project_id: 'p1' });
  release.mockResolvedValue(true);
  releaseForAttempt.mockResolvedValue(0);
});

describe('a rehearsal is private, and the slot is really reserved', () => {
  it('reserves the single Zoom host before creating any room', async () => {
    // The whole point of PR 2902 was an exclusion constraint nothing called.
    const r = await startPracticeAttempt(input());
    expect(r.ok).toBe(true);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve.mock.calls[0][0]).toMatchObject({
      enrollmentId: 'e1', startAt: START, endAt: END, mode: 'practice_solo', assignmentId: 'as1',
    });
  });

  it('books the room PRIVATE — the service default is public and would publish it', async () => {
    await startPracticeAttempt(input());
    expect(book).toHaveBeenCalledTimes(1);
    expect(book.mock.calls[0][1]).toMatchObject({ privacy: 'private', variant: 'demo', related_project_id: 'p1' });
  });

  it('keys the booking off the attempt so a retry reuses one room, not two', async () => {
    await startPracticeAttempt(input());
    expect(book.mock.calls[0][1].idempotency_key).toBe('presentation-attempt-at1');
  });

  it('hands back a truthful next-available time instead of a bare refusal', async () => {
    const next = new Date('2026-11-04T20:00:00Z');
    reserve.mockResolvedValue({ ok: false, reason: 'class_window', nextAvailable: next, message: 'A class owns the host then.' });

    const r = await startPracticeAttempt(input());

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('slot_unavailable');
    if (r.reason !== 'slot_unavailable') return;
    expect(r.why).toBe('class_window');
    expect(r.nextAvailable).toBe(next.toISOString());
    // And no room was created for a session that cannot happen.
    expect(book).not.toHaveBeenCalled();
  });
});

describe('the slot is given back when the room cannot be made', () => {
  it('releases the reservation if createBooking throws', async () => {
    // Otherwise the host is held for half an hour for a meeting that never existed,
    // and the next student is told "taken" about a ghost.
    book.mockRejectedValue(new Error('zoom unavailable'));

    await expect(startPracticeAttempt(input())).rejects.toThrow('zoom unavailable');

    expect(release).toHaveBeenCalledWith('res1', 'booking_failed');
  });

  it('does not release the slot when everything succeeds', async () => {
    await startPracticeAttempt(input());
    expect(release).not.toHaveBeenCalled();
  });
});

describe('double-click makes one attempt; a deliberate retry makes another', () => {
  it('a racing second insert reads back the winner rather than making a second take', async () => {
    attempts.create.mockRejectedValueOnce(uniqueViolation());
    const winner = attemptRow({ id: 'at-winner', attempt_no: 1 });
    attempts.findOne.mockResolvedValue(winner);

    const r = await startPracticeAttempt(input());

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.created).toBe(false);
    expect(r.session.attemptId).toBe('at-winner');
    // One insert attempted, none retried at a higher number.
    expect(attempts.create).toHaveBeenCalledTimes(1);
    expect(attempts.findOne).toHaveBeenCalledWith({ where: { assignment_id: 'as1', attempt_no: 1 } });
  });

  it('resumes the open take instead of opening a second one', async () => {
    attempts.findAll.mockResolvedValue([attemptRow({ id: 'at-open', attempt_no: 2, attempt_state: 'draft' })]);
    const r = await startPracticeAttempt(input());
    expect(attempts.create).not.toHaveBeenCalled();
    if (!r.ok) return;
    expect(r.session.attemptId).toBe('at-open');
  });

  it('a deliberate retry allocates the NEXT number, leaving the earlier take alone', async () => {
    const earlier = attemptRow({ id: 'at1', attempt_no: 1, attempt_state: 'recorded', ended_at: new Date() });
    attempts.findAll.mockResolvedValue([earlier]);

    const r = await startPracticeAttempt(input({ newAttempt: true }));

    expect(attempts.create).toHaveBeenCalledTimes(1);
    expect(attempts.create.mock.calls[0][0]).toMatchObject({ assignment_id: 'as1', attempt_no: 2 });
    if (!r.ok) return;
    expect(r.created).toBe(true);
    // Previous evidence retained: the earlier attempt was never written to.
    expect((earlier as any).update).not.toHaveBeenCalled();
  });

  it('a repeat click on an already-booked take reserves nothing', async () => {
    attempts.findAll.mockResolvedValue([attemptRow({ id: 'at9', attempt_no: 9, booking_id: 'b1', attempt_state: 'scheduled' })]);
    bookings.findByPk.mockResolvedValue({ id: 'b1', room_id: 'r1', meeting_link: 'x', state: 'scheduled', related_project_id: 'p1' });

    const r = await startPracticeAttempt(input());

    expect(reserve).not.toHaveBeenCalled();
    expect(book).not.toHaveBeenCalled();
    if (!r.ok) return;
    expect(r.created).toBe(false);
    expect(r.session.bookingId).toBe('b1');
  });
});

describe('ownership', () => {
  it('a project that is not yours is indistinguishable from one that does not exist', async () => {
    mockTree.mockResolvedValue(null);
    const r = await startPracticeAttempt(input({ projectId: 'someone-elses' }));
    expect(r).toEqual({ ok: false, reason: 'not_found' });
    // Nothing reserved, nothing booked, nothing written.
    expect(reserve).not.toHaveBeenCalled();
    expect(book).not.toHaveBeenCalled();
    expect(attempts.create).not.toHaveBeenCalled();
  });

  it('abandoning someone elses attempt releases nothing', async () => {
    mockTree.mockResolvedValue(null);
    const r = await abandonPracticeAttempt('e1', 'not-mine', 'at1', 'res1');
    expect(r).toEqual({ ok: false });
    expect(release).not.toHaveBeenCalled();
  });
});

describe('abandoning a take', () => {
  it('gives the slot back but keeps the attempt number spent', async () => {
    const row = attemptRow({ id: 'at1', attempt_no: 1, booking_id: 'b1' });
    attempts.findByPk.mockResolvedValue(row);

    const r = await abandonPracticeAttempt('e1', 'p1', 'at1', 'res1');

    expect(r).toEqual({ ok: true });
    expect(release).toHaveBeenCalledWith('res1', 'abandoned_by_student');
    // Cleared of its room, but still row attempt_no 1 — the next take is genuinely
    // a later take, and anything already attached to this one survives.
    expect((row as any).update).toHaveBeenCalledWith({ attempt_state: 'draft', booking_id: null, room_id: null });
    expect(row.attempt_no).toBe(1);
  });
});

describe('the room the take pointed at is gone', () => {
  // Production, 2026-11-04. A student deleted the room his past rehearsal used.
  // `deleteRoom` hard-deletes the room's bookings and nothing cleared
  // `presentation_attempts.booking_id`, so the attempt pointed at a row that was no
  // longer there. This endpoint answered "already booked" to every request to book
  // another time, and the panel showed a room with no time in it forever. He emailed
  // twice over two days asking how to get another room.
  it('clears a booking_id that no longer resolves, and books a new slot', async () => {
    const row = attemptRow({ id: 'at1', booking_id: 'b-deleted', room_id: 'r-deleted', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([row]);
    bookings.findByPk.mockResolvedValue(null); // the row was hard-deleted with the room

    const r = await startPracticeAttempt(input());

    expect(r.ok).toBe(true);
    // The dangling reference is cleared rather than reported as a room.
    expect((row as any).update).toHaveBeenCalledWith({ booking_id: null, room_id: null });
    // And the student actually gets what they asked for: a new reservation.
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(book).toHaveBeenCalledTimes(1);
  });

  it('releases the hold the dead take was still keeping on the host', async () => {
    // All seven reservations in production were still `held` with released_at null:
    // nothing had ever released one. A hold for a rehearsal that cannot happen is
    // the host's time, taken from whoever asks next.
    const row = attemptRow({ id: 'at1', booking_id: 'b-deleted', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([row]);
    bookings.findByPk.mockResolvedValue(null);

    await startPracticeAttempt(input());

    expect(releaseForAttempt).toHaveBeenCalledWith('at1', 'booking_no_longer_exists');
  });

  it('treats a CANCELLED booking the same as a deleted one', async () => {
    // The soft path dead-ends identically: the row still exists, so booking_id is
    // truthy, and nothing looked at the state.
    const row = attemptRow({ id: 'at1', booking_id: 'b1', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([row]);
    bookings.findByPk.mockResolvedValue({ id: 'b1', state: 'cancelled', related_project_id: 'p1' });

    const r = await startPracticeAttempt(input());

    expect(r.ok).toBe(true);
    expect((row as any).update).toHaveBeenCalledWith({ booking_id: null, room_id: null });
    expect(book).toHaveBeenCalledTimes(1);
  });

  it('still refuses to double-book a take whose room is alive', async () => {
    // The guard this repairs must not become a way to mint two rooms on one Zoom
    // host: a live booking is still a no-op, exactly as before.
    const row = attemptRow({ id: 'at1', booking_id: 'b1', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([row]);
    bookings.findByPk.mockResolvedValue({ id: 'b1', state: 'scheduled', related_project_id: 'p1', start_at: START });

    const r = await startPracticeAttempt(input());

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.created).toBe(false);
    expect(reserve).not.toHaveBeenCalled();
    expect(book).not.toHaveBeenCalled();
    expect((row as any).update).not.toHaveBeenCalled();
  });

  it('is safe to click twice — the healed take is then a live room, not a second one', async () => {
    // Idempotency, the way it actually happens: the student reloads the dead panel
    // and clicks Reserve twice. The first call clears the dangling reference and
    // books a room; the second must find THAT room and do nothing, or one student
    // ends up holding the single Zoom host twice.
    const row = attemptRow({ id: 'at1', booking_id: 'b-deleted', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([row]);
    bookings.findByPk.mockResolvedValue(null);

    await startPracticeAttempt(input());
    expect(row.booking_id).toBe('b1'); // re-attached to the room just made

    releaseForAttempt.mockClear(); reserve.mockClear(); book.mockClear();
    bookings.findByPk.mockResolvedValue({ id: 'b1', state: 'scheduled', related_project_id: 'p1', start_at: START });

    const second = await startPracticeAttempt(input());

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.created).toBe(false);
    // Nothing healed, nothing reserved, no second room.
    expect(releaseForAttempt).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(book).not.toHaveBeenCalled();
  });
});

describe('RND-42: the open take\'s room has expired', () => {
  const TWO_DAYS_AFTER = Date.parse('2026-11-06T20:00:00Z'); // the 19:30 end + more than a day
  const expired = { id: 'old-b', state: 'scheduled', related_project_id: 'p1', start_at: START, end_at: END };

  it('opens a NEW take and books it, instead of handing back the expired room', async () => {
    nowSpy.mockReturnValue(TWO_DAYS_AFTER);
    const open = attemptRow({ id: 'at1', attempt_no: 1, booking_id: 'old-b', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([open]);
    bookings.findByPk.mockResolvedValue(expired);
    attempts.create.mockImplementationOnce(async (v: Record<string, unknown>) => attemptRow({ ...v, id: 'at2' }));

    const r = await startPracticeAttempt(input({ startAt: new Date('2026-12-28T19:00:00Z'), endAt: new Date('2026-12-28T19:30:00Z') }));

    expect(r.ok).toBe(true);
    expect(attempts.create).toHaveBeenCalledWith(expect.objectContaining({ attempt_no: 2 }));
    expect(book).toHaveBeenCalledTimes(1);
    expect(book.mock.calls[0][1].idempotency_key).toBe('presentation-attempt-at2');
    expect((open as any).update).not.toHaveBeenCalled(); // the old take keeps its booking, as history
    if (r.ok) expect(r.session.bookingId).toBe('b1');
  });

  it('a room that has not expired is still a no-op repeat click (the control)', async () => {
    const open = attemptRow({ id: 'at1', attempt_no: 1, booking_id: 'old-b', attempt_state: 'scheduled' });
    attempts.findAll.mockResolvedValue([open]);
    bookings.findByPk.mockResolvedValue(expired); // pinned "now" is the fixture day: not expired

    const r = await startPracticeAttempt(input());

    expect(r.ok && r.created).toBe(false);
    expect(attempts.create).not.toHaveBeenCalled();
    expect(book).not.toHaveBeenCalled();
  });
});
