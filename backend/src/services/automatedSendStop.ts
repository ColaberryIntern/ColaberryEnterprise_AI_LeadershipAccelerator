/**
 * The one question every automated sender asks before it contacts a person:
 * "has someone stopped automated contact?" (stop-guard plan X1).
 *
 * WHY A SHARED READER. Before this, each sender read `system_kill_switch` its
 * own way. Most used the lenient `isKillSwitchActive()`, which answers "off"
 * when the read fails, so a database blip during an emergency stop quietly
 * let automated mail, DMs and calls through. Some read nothing at all. This
 * module gives them one strict answer with one failure mode.
 *
 * THE CONTRACT.
 *  - Never throws. Every outcome is a verdict.
 *  - Flag on                -> { stopped: true,  cause: 'flag_on' }
 *  - Flag cannot be read    -> { stopped: true,  cause: 'unreadable' } plus ONE
 *                              JSON log line (`automated_send_stop.unreadable`)
 *  - Flag off / never set   -> { stopped: false, cause: 'clear' }
 *  "Never set" is a successful read: `getSetting` returns null for a missing
 *  row (the key has no DEFAULTS entry) and boot seeds the row as `false`, so
 *  failing closed blocks contact only when the answer is genuinely unknown.
 *
 * WHAT A CALLER DOES WITH `stopped: true`. It does not send, and it throws or
 * returns `AutomatedSendBlockedError` (or its own "held" outcome). A block is
 * never a retry, never a fallback send, never a failure count, never a health
 * penalty and never recorded as "sent". Nothing held by the switch is released
 * automatically when the switch turns off (plan X5): a person decides.
 *
 * NOT HANDLED HERE. Exempt purposes (login, security, billing, staff mail)
 * never call this; that classification lives with the email purpose types.
 * Host scripts outside the container use the `.js` twin at
 * `scripts/lib/automatedSendStop.js`, which reads the same row through psql.
 */
import { isKillSwitchActiveStrict } from './launchSafety';
import { classifyError } from '../utils/errorClassifier';

export type AutomatedSendStopCause = 'flag_on' | 'unreadable' | 'clear';

export type AutomatedSendStopVerdict =
  | { stopped: true; cause: 'flag_on' | 'unreadable' }
  | { stopped: false; cause: 'clear' };

/**
 * Read the stop. `source` names the sender for the log line only (an id like
 * 'dara_reply'; never an address or a message body).
 */
export async function readAutomatedSendStop(source = 'unspecified'): Promise<AutomatedSendStopVerdict> {
  try {
    return (await isKillSwitchActiveStrict())
      ? { stopped: true, cause: 'flag_on' }
      : { stopped: false, cause: 'clear' };
  } catch (err: unknown) {
    // A missing test mock lands here too (TypeError): it fails CLOSED, so a
    // forgotten mock shows up as a blocked send rather than a silent pass.
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'automated_send_stop.unreadable',
      outcome: 'failure',
      error_class: classifyError(err),
      context: { source },
    }));
    return { stopped: true, cause: 'unreadable' };
  }
}

/** Thrown (or returned) by a sender that was stopped before contacting anyone. */
export class AutomatedSendBlockedError extends Error {
  readonly error_class = 'AutomatedSendBlocked' as const;
  readonly cause_code: 'flag_on' | 'unreadable';
  readonly source: string;

  constructor(source: string, cause: 'flag_on' | 'unreadable') {
    super(`Automated send stopped (${cause}) for ${source}`);
    this.name = 'AutomatedSendBlockedError';
    this.cause_code = cause;
    this.source = source;
  }
}

/**
 * True for an AutomatedSendBlockedError, checked by its `error_class` as well as
 * by class, so it still matches across module copies (jest module resets,
 * errors re-thrown through a queue). Callers check this FIRST in a catch,
 * before any retry or failure bookkeeping.
 */
export function isAutomatedSendBlocked(err: unknown): err is AutomatedSendBlockedError {
  return err instanceof AutomatedSendBlockedError
    || (typeof err === 'object' && err !== null
      && (err as { error_class?: unknown }).error_class === 'AutomatedSendBlocked');
}

/** Convenience for callers that throw: read, and throw if stopped. */
export async function assertAutomatedSendAllowed(source: string): Promise<void> {
  const verdict = await readAutomatedSendStop(source);
  if (verdict.stopped) throw new AutomatedSendBlockedError(source, verdict.cause);
}
