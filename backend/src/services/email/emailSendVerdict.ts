/**
 * The kill-switch decision for one email, by purpose (stop-guard release 5).
 *
 * Called once per send by `guardedSendMail`, before the dev guard and the
 * provider. The rules (plan X1, D10, D13):
 *
 *   1. An exempt purpose (login, security, billing, and staff whose recipients
 *      are ALL internal) sends without reading the switch. A database outage
 *      therefore cannot hold a login link or an invoice.
 *   2. A `staff` send with any recipient outside INTERNAL_EMAIL_DOMAINS is
 *      treated as `automated`, and one JSON warning says so (D13).
 *   3. A missing or unknown purpose (an untyped caller; tsc catches typed ones)
 *      is treated as `automated` and logged: the safe direction.
 *   4. `automated` asks the one shared reader, `readAutomatedSendStop` (X1). On
 *      or unreadable means "do not send"; the verdict carries the stub response
 *      string guardedSendMail returns, so callers can tell the two apart.
 *
 * Never throws: the shared reader never throws, and nothing else here does I/O.
 */
import { AutomatedSendBlockedError, readAutomatedSendStop } from '../automatedSendStop';
import {
  EXEMPT_EMAIL_PURPOSES,
  KILL_SWITCH_BLOCK_RESPONSE,
  allRecipientsInternal,
  isEmailPurpose,
  killSwitchBlockCause,
  recipientAddresses,
  type EmailPurpose,
  type KillSwitchBlockResponse,
} from './emailPurpose';

export type EmailSendVerdict =
  | { send: true; effectivePurpose: EmailPurpose }
  | { send: false; effectivePurpose: 'automated'; cause: 'flag_on' | 'unreadable'; response: KillSwitchBlockResponse };

export interface VerdictFields {
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
  subject?: unknown;
}

function warn(event: string, context: Record<string, unknown>): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'warn',
    service: 'backend',
    event,
    outcome: 'partial',
    context,
  }));
}

/**
 * For senders whose callers expect a throw on non-delivery: turn guardedSendMail's
 * kill-switch stub into AutomatedSendBlockedError (a hold, never a failure).
 */
export function throwIfKillSwitchBlocked(info: unknown, source: string): void {
  const cause = killSwitchBlockCause(info);
  if (cause) throw new AutomatedSendBlockedError(source, cause);
}

/** Decide whether this email may go out under the kill switch. */
export async function decideEmailSend(purpose: EmailPurpose, fields: VerdictFields): Promise<EmailSendVerdict> {
  const subject = String(fields.subject ?? '').slice(0, 120);
  let effective: EmailPurpose = purpose;

  if (!isEmailPurpose(purpose)) {
    // Only reachable from an untyped caller (a test double or plain JS).
    warn('email.purpose_missing', { given: purpose === undefined ? null : String(purpose), treated_as: 'automated', subject });
    effective = 'automated';
  } else if (purpose === 'staff' && !allRecipientsInternal(fields)) {
    // D13. Counts only: an outside address is personal data and stays out of the log.
    warn('email.staff_purpose_outside_recipient', {
      recipients: recipientAddresses(fields).length,
      treated_as: 'automated',
      subject,
    });
    effective = 'automated';
  }

  if (EXEMPT_EMAIL_PURPOSES.has(effective)) return { send: true, effectivePurpose: effective };

  const stop = await readAutomatedSendStop('email');
  if (!stop.stopped) return { send: true, effectivePurpose: 'automated' };
  return {
    send: false,
    effectivePurpose: 'automated',
    cause: stop.cause,
    response: KILL_SWITCH_BLOCK_RESPONSE[stop.cause],
  };
}
