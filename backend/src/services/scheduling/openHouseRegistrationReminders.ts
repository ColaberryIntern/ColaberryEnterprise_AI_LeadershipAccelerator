/**
 * Open House reminders (24h / 1h) to one event's REGISTRATIONS: the recipient loop moved out
 * of schedulerService.ts's runOpenHouseReminderSweep (plan X4: that file is oversize, so it
 * keeps only the call site). The sweep there still decides WHETHER and WHICH window
 * (countdown campaign live, readable start, reminder window); this module decides WHO.
 *
 * Arming is per registration: open_house_registrations.reminder_24h_sent_at /
 * reminder_1h_sent_at (existing columns, via markRegistrationReminded). A paused account is
 * already stamped without a send ("decision made for this window"); the stop now uses the
 * same meaning.
 *
 * Stop guard (R4, plan X5 "nothing held is released automatically"):
 *   - stop A (read once per tick by the caller) holds every pending registration;
 *   - stop B (read before each send) holds the rest of the list;
 * either way every held registration is STAMPED, so it is never sent after the stop clears,
 * and one `open_house_reminder.held_by_stop` line records sent/held counts. The stamp column
 * cannot tell "held" from "sent" (X3: no schema change); the log line is the audit record.
 *
 * Failure modes:
 *   - A provider error on one registration: logged, NOT stamped, retried next tick while the
 *     window is open (unchanged from the original loop).
 *   - A failed stamp on a HELD registration: logged as JSON (error_class), the loop goes on;
 *     that registration may be sent after the stop clears (bounded: one row per failure).
 *   - The pending list is capped per query (listRegistrationsAwaitingReminder). When held,
 *     the list is re-read and stamped up to MAX_HELD_BATCHES times so a large list is not
 *     left half-stamped; past that cap the remainder is logged as `unstamped_remaining`.
 *   - A failed stop read counts as stopped (shared strict reader).
 */
import { readAutomatedSendStop, type AutomatedSendStopVerdict } from '../automatedSendStop';
import { logAutomatedSendHeld } from '../automatedSendHeldLog';
import { isNotificationSuppressed, type SuppressibleEnrollment } from '../notifications/enrollmentNotificationSuppression';
import { sendSessionReminder } from '../emailService';
import { listRegistrationsAwaitingReminder, markRegistrationReminded, type ReminderRecipient } from '../openHouseReminders';
import type { ReminderWindow } from '../openHouseReminderPolicy';
import type { SessionReminderData } from '../email/sessionReminderEmail';
import { Enrollment } from '../../models';
import { redactForLogs } from '../../utils/piiRedaction';
import { classifyError } from '../../utils/errorClassifier';

const SOURCE = 'open_house_reminder';
export const MAX_HELD_BATCHES = 20;

/** The LiveSession fields this sender reads. */
export interface OpenHouseReminderSession {
  id: string;
  session_number: number;
  title: string;
  session_date: string;
  start_time: string;
  meeting_link?: string | null;
  materials_json?: SessionReminderData['materialsJson'];
}

export interface OpenHouseReminderDeps {
  listPending(eventId: string, window: ReminderWindow): Promise<ReminderRecipient[]>;
  findEnrollments(ids: string[]): Promise<Array<SuppressibleEnrollment & { id?: string }>>;
  mark(registrationId: string, window: ReminderWindow): Promise<void>;
  send: typeof sendSessionReminder;
  readStop(source: string): Promise<AutomatedSendStopVerdict>;
}

const defaultDeps: OpenHouseReminderDeps = {
  listPending: (eventId, window) => listRegistrationsAwaitingReminder(eventId, window),
  findEnrollments: async (ids) =>
    (await Enrollment.findAll({ where: { id: ids } })) as unknown as Array<SuppressibleEnrollment & { id?: string }>,
  mark: (registrationId, window) => markRegistrationReminded(registrationId, window),
  send: sendSessionReminder,
  readStop: readAutomatedSendStop,
};

export interface OpenHouseReminderResult { sent: number; withheld: number; held: number }

export async function remindOpenHouseRegistrations(
  session: OpenHouseReminderSession,
  eventId: string,
  window: ReminderWindow,
  stopA: AutomatedSendStopVerdict,
  deps: OpenHouseReminderDeps = defaultDeps,
): Promise<OpenHouseReminderResult> {
  const pending = await deps.listPending(eventId, window);
  if (pending.length === 0) return { sent: 0, withheld: 0, held: 0 };

  // Suppression is checked where the account is known. A registration with no enrollment
  // still gets its reminder: they asked for this specific event (transactional, not marketing).
  const withAccounts = pending.filter((r) => r.enrollment_id);
  const enrollments = withAccounts.length ? await deps.findEnrollments(withAccounts.map((r) => r.enrollment_id as string)) : [];
  const suppressedIds = new Set(enrollments.filter((e) => isNotificationSuppressed(e)).map((e) => String(e.id)));

  let sent = 0;
  let withheld = 0;
  let heldCause: 'flag_on' | 'unreadable' | null = stopA.stopped ? stopA.cause : null;
  const heldRows: ReminderRecipient[] = [];
  for (const r of pending) {
    if (r.enrollment_id && suppressedIds.has(String(r.enrollment_id))) {
      // Stamped anyway: the decision for this window has been made for this person.
      await deps.mark(r.registration_id, window);
      withheld += 1;
      continue;
    }
    if (!heldCause) {
      const stopB = await deps.readStop(SOURCE);
      if (stopB.stopped) {
        logAutomatedSendHeld(SOURCE, 'B', stopB.cause, { session_id: String(session.id) });
        heldCause = stopB.cause;
      }
    }
    if (heldCause) { heldRows.push(r); continue; }
    try {
      await deps.send({
        to: r.email,
        fullName: r.name || '',
        sessionTitle: session.title,
        sessionNumber: session.session_number,
        sessionDate: session.session_date,
        startTime: session.start_time,
        sessionId: String(session.id),
        meetingLink: session.meeting_link || null,
        materialsJson: session.materials_json || null,
        isOneHour: window === '1h',
        isOpenHouse: true,
      });
      // Stamped immediately after the send, per recipient, so an interrupted sweep
      // re-sends at most the one in flight rather than the whole list.
      await deps.mark(r.registration_id, window);
      sent += 1;
    } catch (err: unknown) {
      // NOT stamped: a failed send is retried on the next tick while the window is open.
      console.error(`[Scheduler] Open House ${window} reminder failed for ${redactForLogs(r.email)}:`, (err as Error)?.message);
    }
  }

  if (heldCause) {
    const held = await stampHeld(heldRows, eventId, window, deps);
    logOpenHouseHeld(session.id, eventId, window, sent, held.stamped, held.unstampedRemaining, heldCause);
    return { sent, withheld, held: held.stamped };
  }
  console.log(`[Scheduler] Open House ${eventId}: ${window} reminder sent to ${sent}, withheld from ${withheld} paused`);
  return { sent, withheld, held: 0 };
}

/** Stamp every held registration, then drain any rows past the list cap (bounded). */
async function stampHeld(
  first: ReminderRecipient[], eventId: string, window: ReminderWindow, deps: OpenHouseReminderDeps,
): Promise<{ stamped: number; unstampedRemaining: number }> {
  let stamped = 0;
  let batch = first;
  for (let i = 0; i < MAX_HELD_BATCHES; i += 1) {
    let progressed = 0;
    for (const r of batch) {
      try { await deps.mark(r.registration_id, window); stamped += 1; progressed += 1; }
      catch (err: unknown) { logHeldStampFailed(r.registration_id, eventId, window, err); }
    }
    batch = await deps.listPending(eventId, window);
    if (batch.length === 0 || progressed === 0) break; // done, or stamping is failing: stop
  }
  return { stamped, unstampedRemaining: batch.length };
}

function logOpenHouseHeld(
  sessionId: string, eventId: string, window: ReminderWindow, sent: number, held: number,
  unstampedRemaining: number, cause: 'flag_on' | 'unreadable',
): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
    event: 'open_house_reminder.held_by_stop', outcome: 'partial', error_class: 'AutomatedSendBlocked',
    context: { session_id: String(sessionId), event_id: eventId, window, sent, held, unstamped_remaining: unstampedRemaining, cause },
  }));
}

function logHeldStampFailed(registrationId: string, eventId: string, window: ReminderWindow, err: unknown): void {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'backend',
    event: 'open_house_reminder.held_stamp_failed', outcome: 'failure', error_class: classifyError(err),
    context: { registration_id: registrationId, event_id: eventId, window },
  }));
}
