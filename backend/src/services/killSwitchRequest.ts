/**
 * What a POST to the kill-switch route asked for, decided from the body Express already parsed.
 *
 * The switch changes only for a clear request. Anything else is `reject`, and the route answers it
 * with a 400 that changes nothing. Before this check, the route turned the switch OFF for any body
 * without a truthy `activate`, including `{}`, which is what a correct activation becomes when it is
 * sent without the `Content-Type: application/json` header.
 *
 * - Activate: own `activate` is exactly `true`, and own `reason` is text that is not blank
 *   (`trim()`). Other fields are allowed, so an unneeded field cannot block an emergency stop.
 * - Deactivate: own `activate` is exactly `false`, and the only other field, if any, is an own text
 *   `reason` (blank allowed). Any other field, own or inherited, blocks it, so a mixed request
 *   cannot lift a stop.
 * - Nothing is coerced, and an accepted reason is returned unchanged.
 *
 * NOT HANDLED: `JSON.parse` keeps only the last value of a repeated key, so a body that repeats
 * `activate` is judged by its last value. Seeing that would need the raw body.
 *
 * Pure: no I/O. Imports only `zod`.
 */
import { z } from 'zod';

export type KillSwitchRequest =
  | { action: 'activate'; reason: string }
  | { action: 'deactivate' }
  | { action: 'reject' };

/** Other fields are allowed, so an emergency stop is never blocked by one. */
const ACTIVATE = z.object({
  activate: z.literal(true),
  reason: z.string().refine((reason) => reason.trim() !== ''),
});

/** Strict: a deactivation carrying anything else is unclear and is refused. */
const DEACTIVATE = z.strictObject({
  activate: z.literal(false),
  reason: z.string().optional(),
});

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** An enumerable field that came from the prototype. Object.prototype's own members are not enumerable. */
function hasInheritedField(value: object): boolean {
  for (const key in value) {
    if (!hasOwn(value, key)) return true;
  }
  return false;
}

export function parseKillSwitchRequest(body: unknown): KillSwitchRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { action: 'reject' };
  const fields = body as Record<string, unknown>;
  if (!hasOwn(fields, 'activate') || typeof fields.activate !== 'boolean') return { action: 'reject' };

  if (fields.activate === true) {
    if (!hasOwn(fields, 'reason')) return { action: 'reject' };
    const parsed = ACTIVATE.safeParse(fields);
    return parsed.success ? { action: 'activate', reason: parsed.data.reason } : { action: 'reject' };
  }

  if (hasInheritedField(fields) || ('reason' in fields && !hasOwn(fields, 'reason'))) return { action: 'reject' };
  return DEACTIVATE.safeParse(fields).success ? { action: 'deactivate' } : { action: 'reject' };
}

export const KILL_SWITCH_REJECTION_MESSAGE =
  'Nothing was changed. The request was unclear or was not sent as JSON. This does not show whether the switch is on. '
  + "Send the header 'Content-Type: application/json' and exactly one of the bodies below, with each field only once. "
  + "Check the header before retrying. To stop calls, do not wait for this request: use the runbook's emergency stop.";

export interface KillSwitchRejection {
  error: 'ValidationError';
  message: string;
  to_turn_on: { activate: true; reason: '<why>' };
  to_turn_off: { activate: false };
  correlation_id: string;
}

/**
 * The 400 body. Fixed text plus the server's own correlation ID: it never includes anything the
 * caller sent. Every 400 carries the header advice, because a body sent without the JSON header
 * arrives as `{}` and cannot be told apart from an empty request.
 */
export function killSwitchRejection(correlationId: string): KillSwitchRejection {
  return {
    error: 'ValidationError',
    message: KILL_SWITCH_REJECTION_MESSAGE,
    to_turn_on: { activate: true, reason: '<why>' },
    to_turn_off: { activate: false },
    correlation_id: correlationId,
  };
}

export const UNHANDLED_KILL_SWITCH_ACTION_MESSAGE = 'Nothing was changed. The kill switch request had an action this server does not handle.';

/**
 * The `default` of the route's switch. Taking `never` makes `tsc` fail when an action is added to
 * `KillSwitchRequest` without a case. At runtime it throws a fixed message, never the input.
 */
export function unhandledKillSwitchAction(action: never): never {
  void action;
  throw new Error(UNHANDLED_KILL_SWITCH_ACTION_MESSAGE);
}
