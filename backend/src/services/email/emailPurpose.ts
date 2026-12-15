/**
 * Why an email is being sent, and what the kill switch does about it
 * (stop-guard plan release 5, decisions D10 and D13).
 *
 * EVERY call to `guardedSendMail` names one of these purposes, as a required
 * second argument that tsc enforces. The purpose decides whether the emergency
 * stop applies:
 *
 *   automated  Contact the platform decided to make (reminders, nudges, digests,
 *              campaign and agent mail, mail a person approved for automatic
 *              sending). STOPPED while the switch is on, and when it cannot be
 *              read (rule 3).
 *   login      A sign-in link or code. Exempt (rule 2): a stop must never lock
 *              people out.
 *   security   Account-safety mail. Exempt (rule 2).
 *   billing    Mail about money already agreed (invoice, payment confirmation,
 *              renewal). Exempt (rule 2; D11).
 *   staff      Mail to our own people. Exempt, but ONLY when every recipient's
 *              domain is in INTERNAL_EMAIL_DOMAINS (D13). A `staff` send that
 *              reaches anyone else is treated as `automated` and logged.
 *
 * There is deliberately no `personal` purpose (D10): no caller needs one, and an
 * unused exempt value is only an escape hatch.
 *
 * An exempt purpose NEVER reads the switch (X1), so a database outage cannot
 * delay a login link. That decision lives in `emailSendVerdict.ts`; this module
 * is pure (no I/O, no imports) so anything can read a send result with it.
 */

export const EMAIL_PURPOSES = ['automated', 'login', 'security', 'billing', 'staff'] as const;
export type EmailPurpose = (typeof EMAIL_PURPOSES)[number];

/** Purposes the kill switch never blocks. `staff` is conditional on INTERNAL_EMAIL_DOMAINS. */
export const EXEMPT_EMAIL_PURPOSES: ReadonlySet<EmailPurpose> = new Set<EmailPurpose>(['login', 'security', 'billing', 'staff']);

/**
 * POLICY CONSTANT (D13), not a setting: the domains whose mailboxes are "our
 * own people". A free-text setting (for example admin_notification_emails) can
 * hold any address, so the staff exemption checks the actual recipients against
 * this list at send time. Changing it is a code change and a reviewed decision.
 * Exact domain match, case-insensitive; subdomains are NOT included.
 */
export const INTERNAL_EMAIL_DOMAINS: readonly string[] = ['colaberry.com'];

/** The stub `response` strings guardedSendMail returns for a kill-switch block. */
export const KILL_SWITCH_BLOCK_RESPONSE = {
  flag_on: 'blocked_by_kill_switch',
  unreadable: 'blocked_by_kill_switch_unreadable',
} as const;
export type KillSwitchBlockResponse = (typeof KILL_SWITCH_BLOCK_RESPONSE)[keyof typeof KILL_SWITCH_BLOCK_RESPONSE];

/** True for a value that is one of EMAIL_PURPOSES (runtime check for untyped callers). */
export function isEmailPurpose(value: unknown): value is EmailPurpose {
  return typeof value === 'string' && (EMAIL_PURPOSES as readonly string[]).includes(value);
}

type AddressLike = string | { address?: unknown } | null | undefined;
type AddressField = AddressLike | AddressLike[];

/** Every address in to/cc/bcc, lowercased. Display names are dropped. */
export function recipientAddresses(fields: { to?: unknown; cc?: unknown; bcc?: unknown }): string[] {
  const out: string[] = [];
  const add = (v: AddressField | unknown): void => {
    if (Array.isArray(v)) { v.forEach(add); return; }
    if (v && typeof v === 'object' && 'address' in (v as object)) { add((v as { address?: unknown }).address); return; }
    if (typeof v !== 'string') return;
    // One string may hold a list ("a@x, Name <b@y>"). Take every address-shaped token.
    for (const m of v.matchAll(/[^\s<>,;"']+@[^\s<>,;"']+/g)) out.push(m[0].toLowerCase());
  };
  add(fields.to);
  add(fields.cc);
  add(fields.bcc);
  return out;
}

/**
 * True only when there is at least one recipient and EVERY recipient's domain
 * is in INTERNAL_EMAIL_DOMAINS. No recipients at all is not "internal".
 */
export function allRecipientsInternal(fields: { to?: unknown; cc?: unknown; bcc?: unknown }): boolean {
  const addresses = recipientAddresses(fields);
  if (addresses.length === 0) return false;
  return addresses.every((a) => INTERNAL_EMAIL_DOMAINS.includes(a.slice(a.lastIndexOf('@') + 1)));
}

/**
 * The not-sent result for a guardedSendMail stub, or null when the send was not
 * blocked. Every `blocked_by_*` response is a non-delivery: a kill-switch block
 * carries errorClass `AutomatedSendBlocked` (a hold, never a failure or a retry,
 * plan X1) and its cause; any other block (the dev guard) is `SendBlocked`.
 * Used by callers that turn a send into `{ ok }`, so a block can never read as
 * `ok: true` and be recorded as sent.
 */
export function blockedSendResult(info: unknown):
  | { ok: false; error: string; errorClass: 'AutomatedSendBlocked'; cause: 'flag_on' | 'unreadable' }
  | { ok: false; error: string; errorClass: 'SendBlocked'; cause: null }
  | null {
  const response = typeof (info as { response?: unknown } | null)?.response === 'string'
    ? (info as { response: string }).response
    : '';
  if (!response.startsWith('blocked_by_')) return null;
  const cause = killSwitchBlockCause(info);
  return cause
    ? { ok: false, error: response, errorClass: 'AutomatedSendBlocked', cause }
    : { ok: false, error: response, errorClass: 'SendBlocked', cause: null };
}

/**
 * Was this send result a kill-switch block, and why? Reads the stub
 * guardedSendMail returns. null means "not a kill-switch block" (it may still be
 * a dev-guard block or an undelivered send; use readSendOutcome for that).
 */
export function killSwitchBlockCause(info: unknown): 'flag_on' | 'unreadable' | null {
  const response = typeof (info as { response?: unknown } | null)?.response === 'string'
    ? (info as { response: string }).response
    : '';
  if (response === KILL_SWITCH_BLOCK_RESPONSE.unreadable) return 'unreadable';
  if (response === KILL_SWITCH_BLOCK_RESPONSE.flag_on) return 'flag_on';
  return null;
}
