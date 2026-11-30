/**
 * Enterprise Client Portal meetings, the booking side (EP1.6): open slots, book, reschedule. The only module
 * that writes client_meetings rows for the client (the staff recap lives in staffMeetings.ts).
 *
 * Calendar: the account lead's calendar when connected, else Ali's (M0 Q3). No lead calendar connection
 * exists yet, so meetingCalendar() returns Ali's (defaultCalendar) and is the seam for adding it.
 *
 * Failure handling (same rules as the intake booking, enterpriseIntakeSchedule.ts):
 *  - Every calendar call has a 15 s timeout; a failure is CalendarUnavailable (503). Nothing is recorded the
 *    calendar did not confirm: the row is written only after the event exists.
 *  - Idempotent: one booking at a time per company (in-process lock; single backend instance); a booking
 *    whose response was lost is ADOPTED by its private property instead of inserted twice; the event's
 *    requestId is stable for (company, start); the row is unique on calendar_event_id.
 *  - Reschedule books the new time FIRST, then cancels the old event exactly once: the old row flips
 *    booked -> cancelled with a conditional UPDATE, and only the caller that flipped it cancels the event.
 *    A failed cancel is logged and the new booking stands (the client keeps a valid meeting).
 */
import { QueryTypes, type Model } from 'sequelize';
import { sequelize } from '../../config/database';
import { ClientMeeting, Enrollment } from '../../models';
import { getAvailableSlots, isSlotFree, insertCampusEvent, findEventsByPrivateProperty, cancelCalendarEvent, type CampusCalendarEvent } from '../calendarService';
import { defaultCalendar } from '../calendarTarget';
import {
  CALENDAR_TIMEOUT_MS, BUFFER_MS, MEETING_MINUTES, ALI_EMAIL, withTimeout, attendeeEmail, earliestMeetingStart, filterSlots, isBookableShape,
  ScheduleRefused, CalendarUnavailable, type OfferedSlots,
} from '../enterpriseIntake/enterpriseIntakeSchedule';
import { TZ } from '../enterpriseIntake/enterpriseIntakeTime';

export const PORTAL_EVENT_KEY = 'client_portal_org';
const WINDOW_DAYS = 21;

/** The calendar a company's meetings go on (M0 Q3 seam: account lead's when connected, else Ali's). */
export const meetingCalendar = (_orgId: string) => defaultCalendar();

export interface BookedView { id: string; startsAt: string; endsAt: string; link: string | null }
const v = (m: Model, k: string) => m.get(k) as never;
const toView = (m: Model): BookedView => ({ id: v(m, 'id'), startsAt: new Date(v(m, 'starts_at')).toISOString(), endsAt: new Date(v(m, 'ends_at')).toISOString(), link: v(m, 'link') });

const log = (event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, error_class?: string) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({ level: outcome === 'failure' ? 'error' : 'info', service: 'client-portal-meetings', event, outcome, ...(error_class ? { error_class } : {}), context }));

/** Open 30-minute slots from the next business day, within three weeks. */
export async function meetingSlots(orgId: string, now = new Date()): Promise<OfferedSlots> {
  const earliest = earliestMeetingStart(now);
  try {
    const avail = await withTimeout(getAvailableSlots(WINDOW_DAYS, meetingCalendar(orgId)), CALENDAR_TIMEOUT_MS, 'calendar availability');
    return { earliest: earliest.toISOString(), timezone: TZ, dates: filterSlots(avail, earliest) };
  } catch (err) {
    log('client_portal_meeting_slots_failed', 'failure', { org_id: orgId, message: String((err as Error)?.message || err).slice(0, 200) }, 'UpstreamUnavailable');
    throw err instanceof CalendarUnavailable ? err : new CalendarUnavailable(String((err as Error)?.message || err).slice(0, 200));
  }
}

function checkStart(start: Date, now: Date): void {
  if (Number.isNaN(start.getTime()) || !isBookableShape(start)) throw new ScheduleRefused('not_offered', 'That time is not one we offer. Pick one of the times shown.', 400);
  if (start < earliestMeetingStart(now) || start.getTime() > now.getTime() + WINDOW_DAYS * 86_400_000) throw new ScheduleRefused('not_offered', 'Pick one of the times shown.', 400);
}

/** The calendar event for (company, start): adopted if a lost response already created it, else inserted. */
async function eventFor(orgId: string, enrollmentId: string, start: Date, now: Date): Promise<CampusCalendarEvent> {
  const target = meetingCalendar(orgId);
  const tagged = await withTimeout(findEventsByPrivateProperty(PORTAL_EVENT_KEY, orgId, new Date(now.getTime() - 86_400_000), target), CALENDAR_TIMEOUT_MS, 'calendar lookup');
  const adopted = tagged.find((e) => new Date(e.startTime).getTime() === start.getTime());
  if (adopted) return adopted;
  const end = new Date(start.getTime() + MEETING_MINUTES * 60_000);
  const free = await withTimeout(isSlotFree(new Date(start.getTime() - BUFFER_MS), new Date(end.getTime() + BUFFER_MS), target), CALENDAR_TIMEOUT_MS, 'calendar check');
  if (!free) throw new ScheduleRefused('slot_taken', 'That time was just taken. Pick another.');
  const who = await Enrollment.findByPk(enrollmentId, { attributes: ['email', 'full_name'] });
  const email = (who?.get('email') as string | undefined) || '';
  return withTimeout(insertCampusEvent({
    summary: 'Colaberry: your pilot meeting', description: 'Booked from your Colaberry client portal. To move it, use Reschedule in the portal.',
    slotStart: start, attendees: [...(email ? [{ email: await attendeeEmail(email), displayName: (who?.get('full_name') as string) || undefined }] : []), { email: ALI_EMAIL }],
    privateProps: { [PORTAL_EVENT_KEY]: orgId }, requestId: `cp-${orgId}-${start.getTime()}`,
  }, target), CALENDAR_TIMEOUT_MS, 'calendar insert');
}

/** Record a confirmed event; a repeat for the same event returns the existing row. */
async function recordEvent(orgId: string, enrollmentId: string, ev: CampusCalendarEvent, start: Date): Promise<BookedView> {
  await sequelize.query(
    `INSERT INTO client_meetings (org_id, client_visible, starts_at, ends_at, link, calendar_event_id, status, booked_by_enrollment_id)
     VALUES (:orgId, true, :start, :end, :link, :eventId, 'booked', :enr)
     ON CONFLICT (calendar_event_id) WHERE calendar_event_id IS NOT NULL DO NOTHING`,
    { type: QueryTypes.INSERT, replacements: { orgId, start: new Date(ev.startTime || start), end: new Date(ev.endTime || start.getTime() + MEETING_MINUTES * 60_000), link: ev.meetLink || null, eventId: ev.eventId, enr: enrollmentId } },
  );
  const row = await ClientMeeting.findOne({ where: { org_id: orgId, calendar_event_id: ev.eventId } });
  if (!row) throw new CalendarUnavailable('meeting row missing after insert');
  // The event is live on the calendar (we just adopted or created it). If its row was marked moved earlier
  // (a reschedule whose cancel failed, then the client picked that time again), it is booked once more.
  if (v(row, 'status') !== 'booked') await row.update({ status: 'booked', updated_at: new Date() });
  return toView(row);
}

/** A calendar or database error mid-booking is "the calendar is not answering" (503); refusals keep their own status. */
const asCalendarError = (err: unknown): Error =>
  (err instanceof ScheduleRefused || err instanceof CalendarUnavailable ? err as Error : new CalendarUnavailable(String((err as Error)?.message || err).slice(0, 200)));

const booking = new Set<string>();
async function exclusive<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  if (booking.has(orgId)) throw new ScheduleRefused('busy', 'Your booking is already going through. Reload in a moment.');
  booking.add(orgId);
  try {
    return await fn();
  } catch (err) {
    log('client_portal_meeting_failed', 'failure', { org_id: orgId, message: String((err as Error)?.message || err).slice(0, 200) }, (err as { error_class?: string })?.error_class || 'UpstreamUnavailable');
    throw asCalendarError(err);
  } finally {
    booking.delete(orgId);
  }
}

export async function bookClientMeeting(orgId: string, enrollmentId: string, startIso: string, now = new Date()): Promise<BookedView> {
  const start = new Date(startIso);
  checkStart(start, now);
  return exclusive(orgId, async () => {
    const ev = await eventFor(orgId, enrollmentId, start, now);
    const booked = await recordEvent(orgId, enrollmentId, ev, start);
    log('client_portal_meeting_booked', 'success', { org_id: orgId, meeting_id: booked.id });
    return booked;
  });
}

/** Move a booked meeting: the new time is booked first; the old one is cancelled once. */
export async function rescheduleClientMeeting(orgId: string, enrollmentId: string, meetingId: string, startIso: string, now = new Date()): Promise<BookedView> {
  const start = new Date(startIso);
  checkStart(start, now);
  return exclusive(orgId, async () => {
    const old = await ClientMeeting.findOne({ where: { id: meetingId, org_id: orgId, client_visible: true, status: 'booked' } });
    if (!old) throw new ScheduleRefused('not_found', 'That meeting was not found.', 404);
    // A meeting that is over keeps its place (and its recap) in Past; book a new one instead.
    if (new Date(v(old, 'ends_at')).getTime() < now.getTime()) throw new ScheduleRefused('past', 'That meeting has already happened. Book a new one instead.', 400);
    // Same time: adopting the existing event and then cancelling it would leave the client with no meeting.
    if (new Date(v(old, 'starts_at')).getTime() === start.getTime()) throw new ScheduleRefused('same_time', 'That is already your meeting time.', 400);
    const booked = await recordEvent(orgId, enrollmentId, await eventFor(orgId, enrollmentId, start, now), start);
    const [flipped] = await ClientMeeting.update({ status: 'cancelled', updated_at: new Date() }, { where: { id: meetingId, org_id: orgId, status: 'booked' } });
    const oldEvent = v(old, 'calendar_event_id') as string | null;
    if (flipped === 1 && oldEvent) {
      await withTimeout(cancelCalendarEvent(oldEvent, meetingCalendar(orgId)), CALENDAR_TIMEOUT_MS, 'calendar cancel').catch((err) =>
        log('client_portal_meeting_cancel_failed', 'failure', { org_id: orgId, meeting_id: meetingId, message: String((err as Error)?.message || err).slice(0, 200) }, 'UpstreamUnavailable'));
    }
    log('client_portal_meeting_rescheduled', 'success', { org_id: orgId, from: meetingId, to: booked.id });
    return booked;
  });
}
