/**
 * Cohort session reminders (24h / 1h) for one live session: moved out of
 * schedulerService.ts's SessionReminders cron (plan X4: that file is oversize,
 * so it keeps only the call site).
 *
 * Arming is persisted on the session row (reminder_24h_sent_at /
 * reminder_1h_sent_at). `sendSessionReminder` has no per-recipient dedup, so
 * the stamp is the ONLY thing that prevents the next 30-minute tick from
 * re-mailing the whole cohort. Arming means "the decision for this window has
 * been made", exactly as for a cohort whose members are all paused.
 *
 * Stop guard (R4, plan X5 "nothing held is released automatically"):
 *   - stop A (read once per tick by the caller) holds the whole session;
 *   - stop B (read before each send) holds the rest of the roster;
 * either way the session is ARMED anyway and one
 * `session_reminder.held_by_stop` line records how many were held. The hold is
 * terminal: members held by the stop never get this window's reminder, and
 * members already mailed are never mailed twice.
 *
 * Failure modes: a provider error on one member is logged and does not stop
 * the sweep or the arming (unchanged from the original loop: no retry, so no
 * duplicate). A failed stop read counts as stopped (shared strict reader).
 * A failed `session.update` throws to the cron wrapper, which logs it; the
 * session is then re-entered next tick (the one remaining duplicate path, as
 * before this move).
 */
import { readAutomatedSendStop, type AutomatedSendStopVerdict } from '../automatedSendStop';
import { logAutomatedSendHeld } from '../automatedSendHeldLog';
import { partitionNotifiable, isSessionStudentEmailOff, type SuppressibleEnrollment } from '../notifications/enrollmentNotificationSuppression';
import { sendSessionReminder } from '../emailService';
import type { SessionReminderData } from '../email/sessionReminderEmail';
import { Enrollment } from '../../models';
import { redactForLogs } from '../../utils/piiRedaction';

export type ReminderWindow = '24h' | '1h';

/** The LiveSession fields this sender reads or writes. */
export interface ReminderSession {
  id: string;
  cohort_id: string;
  session_number: number;
  title: string;
  session_date: string;
  start_time: string;
  meeting_link?: string | null;
  materials_json?: SessionReminderData['materialsJson'];
  email_trigger_config?: unknown;
  reminder_24h_sent_at?: Date | null;
  reminder_1h_sent_at?: Date | null;
  update(values: Partial<Pick<ReminderSession, 'reminder_24h_sent_at' | 'reminder_1h_sent_at'>>): Promise<unknown>;
}

export interface ReminderMember extends SuppressibleEnrollment {
  email: string;
  full_name: string;
}

export interface CohortReminderDeps {
  findActiveMembers(cohortId: string): Promise<ReminderMember[]>;
  send: typeof sendSessionReminder;
  readStop(source: string): Promise<AutomatedSendStopVerdict>;
}

const SOURCE = 'session_reminders';

const defaultDeps: CohortReminderDeps = {
  findActiveMembers: async (cohortId) =>
    (await Enrollment.findAll({ where: { cohort_id: cohortId, status: 'active' } })) as unknown as ReminderMember[],
  send: sendSessionReminder,
  readStop: readAutomatedSendStop,
};

/** Stop A for one SessionReminders tick: read once, logged once when it holds. */
export async function readSessionReminderStopA(
  readStop: CohortReminderDeps['readStop'] = defaultDeps.readStop,
): Promise<AutomatedSendStopVerdict> {
  const verdict = await readStop(SOURCE);
  if (verdict.stopped) logAutomatedSendHeld(SOURCE, 'A', verdict.cause);
  return verdict;
}

export interface CohortReminderResult {
  outcome: 'already_armed' | 'email_off' | 'no_roster' | 'armed';
  sent: number;
  held: number;
}

export async function remindCohortSession(
  session: ReminderSession,
  window: ReminderWindow,
  stopA: AutomatedSendStopVerdict,
  deps: CohortReminderDeps = defaultDeps,
): Promise<CohortReminderResult> {
  const armField = window === '24h' ? 'reminder_24h_sent_at' : 'reminder_1h_sent_at';
  if (session[armField]) return { outcome: 'already_armed', sent: 0, held: 0 }; // survives restarts
  if (isSessionStudentEmailOff(session)) {
    console.log(`[Scheduler] Session ${session.session_number}: student email off for this session, ${window} reminder not sent`);
    return { outcome: 'email_off', sent: 0, held: 0 };
  }
  const members = await deps.findActiveMembers(session.cohort_id);
  // Arming keys off the FULL roster, not the notifiable list: a cohort where
  // everyone is paused must still arm, or it is re-entered every tick forever.
  const { notifiable, suppressed } = partitionNotifiable(members);
  if (suppressed.length > 0) {
    console.log(`[Scheduler] Session ${session.session_number}: withheld ${window} reminder from ${suppressed.length} paused enrollment(s)`);
  }

  let attempted = 0;
  let sent = 0;
  let heldCause: 'flag_on' | 'unreadable' | null = stopA.stopped ? stopA.cause : null;
  if (!heldCause) {
    for (const e of notifiable) {
      const stopB = await deps.readStop(SOURCE);
      if (stopB.stopped) {
        logAutomatedSendHeld(SOURCE, 'B', stopB.cause, { session_id: String(session.id) });
        heldCause = stopB.cause;
        break;
      }
      attempted += 1;
      try {
        await deps.send({
          to: e.email,
          fullName: e.full_name,
          sessionTitle: session.title,
          sessionNumber: session.session_number,
          sessionDate: session.session_date,
          startTime: session.start_time,
          sessionId: String(session.id),
          meetingLink: session.meeting_link || null,
          materialsJson: session.materials_json || null,
          isOneHour: window === '1h',
        });
        sent += 1;
      } catch (err: unknown) {
        console.error(`[Scheduler] Session ${window} reminder failed for ${redactForLogs(e.email)}:`, (err as Error)?.message);
      }
    }
  }

  if (members.length === 0) return { outcome: 'no_roster', sent, held: 0 };
  await session.update({ [armField]: new Date() });
  const held = notifiable.length - attempted;
  if (heldCause) logReminderHeld(session.id, window, sent, held, heldCause);
  else console.log(`[Scheduler] Sent ${window} reminders for session ${session.session_number} to ${notifiable.length} participant(s)`);
  return { outcome: 'armed', sent, held };
}

function logReminderHeld(
  sessionId: string, window: ReminderWindow, sent: number, held: number, cause: 'flag_on' | 'unreadable',
): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'backend',
    event: 'session_reminder.held_by_stop',
    outcome: 'partial',
    error_class: 'AutomatedSendBlocked',
    context: { session_id: String(sessionId), window, sent, held, cause, armed: true },
  }));
}
