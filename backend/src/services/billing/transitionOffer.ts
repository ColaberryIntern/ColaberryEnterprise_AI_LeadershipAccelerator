/**
 * transitionOffer — the Dec 2026 "transition offer" for active students of the old
 * platform (app.colaberry.com), which shuts down at the end of January 2027.
 *
 * What the Saturday Session (Dec 12, 2026) promised, option 2 of three:
 *   exit your current contract + a full year on the new platform at 50% off
 *   = $105 contract release + $894 (half of $1,788) = $999, through Jan 31, 2027 (extended from Dec 31 by Ali on Dec 23).
 * Ali, Dec 12: option 2 is taken through a checkout link on the platform, and when
 * someone pays, Taiwo is emailed automatically so she ends their old contract.
 *
 * How it works:
 *  1. Who qualifies: emails listed in system_settings `transition_offer_emails`
 *     (a JSON array). That list is the AL2-A campaign audience, the people the
 *     offer was sent to. It is a list, not a live CCPP rule, so who can buy is
 *     exactly who was told, and it can be audited.
 *  2. The link is /portal/settings?offer=transition. An eligible member starting an
 *     ANNUAL checkout with offer=transition gets the 50% annual credit (the alumni
 *     credit row, so it expires with the alumni offer on Jan 31 and never stacks) and a one-time $105
 *     surcharge added to that first charge only. subscriptions.surcharge_cents
 *     records it; amount_cents stays the full $1,788 so renewal never repeats it.
 *     A list member who is not a genuine alumnus owes the $105 on any annual
 *     checkout, with or without the link (see billing/checkoutOffers).
 *  3. On first activation of a row with a surcharge, notifyTransitionPaid emails
 *     Taiwo (cc Ali) to end the old contract.
 *
 * Failure modes (Failure-First Design):
 *  - Settings read fails or the value is malformed: fail CLOSED (not eligible), log
 *    with a stable error_class; the member gets the normal checkout, never an error.
 *  - Offer closed (after 31 Jan 2027, Central): not eligible, normal checkout.
 *  - Notification send fails: logged with error_class, never throws, so a paid
 *    activation is never rolled back. activateByRef runs the notify only on the
 *    first activation, so a duplicate webhook does not double-email. If the email is
 *    lost, the row still carries surcharge_cents > 0 and can be found by query.
 * Not handled: a person whose platform email is not on the list. Admissions adds
 * them to the setting; nothing is charged differently until they are on it.
 */
import { ALUMNI_OFFER_END_MS } from '../alumniDiscountRules';

export const TRANSITION_SETTING_KEY = 'transition_offer_emails';
export const TRANSITION_ALERT_TO_KEY = 'transition_offer_alert_to';
export const DEFAULT_TRANSITION_ALERT_TO = 'taiwo@colaberry.com,ali@colaberry.com';
export const TRANSITION_OFFER_PARAM = 'transition';

/** The one-time contract release added to the first annual charge. */
export const TRANSITION_RELEASE_CENTS = 10500;

/** Same deadline as the alumni 50%: end of 31 Jan 2027, Central. */
export const TRANSITION_OFFER_END_MS = ALUMNI_OFFER_END_MS;

export function isTransitionOfferOpen(nowMs: number): boolean {
  return nowMs < TRANSITION_OFFER_END_MS;
}

const norm = (e: unknown): string => String(e ?? '').trim().toLowerCase();

/** The email list out of the stored value; null when it is not an array of strings. */
export function parseEmailList(raw: unknown): Set<string> | null {
  let value: unknown = raw;
  if (typeof raw === 'string') { try { value = JSON.parse(raw); } catch { return null; } }
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return null;
  return new Set((value as string[]).map(norm).filter(Boolean));
}

export type SettingReader = (key: string) => Promise<unknown>;

const defaultReader: SettingReader = async (key) => {
  const { getSetting } = await import('../settingsService');
  return getSetting(key);
};

function warn(event: string, errorClass: string, context: Record<string, unknown>): void {
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'warn', service: 'backend', event, outcome: 'failure', error_class: errorClass, context }));
}

/** Whether this email is on the transition list. Fails closed. */
export async function onTransitionList(email: string | null | undefined, read: SettingReader = defaultReader): Promise<boolean> {
  const e = norm(email);
  if (!e) return false;
  try {
    const raw = await read(TRANSITION_SETTING_KEY);
    if (raw == null) return false; // not configured yet: nobody is on the list
    const list = parseEmailList(raw);
    if (!list) {
      warn('transition_offer_list_invalid', 'ContractViolation', { key: TRANSITION_SETTING_KEY });
      return false;
    }
    return list.has(e);
  } catch (err: any) {
    warn('transition_offer_list_read_failed', 'UpstreamUnavailable', { message: String(err?.message || '').slice(0, 200) });
    return false;
  }
}

/** Whether a checkout should carry the transition terms. Pure. */
export function transitionApplies(input: { offer?: string | null; plan: string; onList: boolean; nowMs: number }): boolean {
  return input.offer === TRANSITION_OFFER_PARAM && input.plan === 'annual' && input.onList && isTransitionOfferOpen(input.nowMs);
}

/** Whether this member may see and use the offer right now (drives the portal banner). */
export async function isTransitionEligible(email: string | null | undefined, nowMs: number, read: SettingReader = defaultReader): Promise<boolean> {
  if (!isTransitionOfferOpen(nowMs)) return false;
  return onTransitionList(email, read);
}

export interface TransitionPaidInfo {
  name: string | null;
  email: string | null;
  enrollmentId: string;
  paidCents: number;
  paymentRef: string;
}

export interface NotifyDeps {
  read: SettingReader;
  send(to: string, title: string, description: string): Promise<void>;
}

const defaultNotifyDeps: NotifyDeps = {
  read: defaultReader,
  async send(to, title, description) {
    const { sendAlertEmail } = await import('../emailService');
    await sendAlertEmail(to, { type: 'warning', severity: 3, title, description, source_type: 'transition_offer', impact_area: 'billing' });
  },
};

/** The email body for Taiwo. Plain facts; no card or bank data. */
export function transitionPaidMessage(info: TransitionPaidInfo): { title: string; description: string } {
  const who = info.name || info.email || info.enrollmentId;
  return {
    title: `Transition offer paid: please end ${who}'s old contract`,
    description: [
      `${who}${info.email && info.name ? ` (${info.email})` : ''} just paid the $999 transition offer on the new platform`,
      `($105 contract release + $894 for a year). Amount collected: $${(info.paidCents / 100).toFixed(2)}.`,
      '',
      'Their new-platform membership is active. Please end their old contract: stop any remaining',
      'payment schedule in PaySimple and close the old agreement.',
      '',
      `Checkout reference: ${info.paymentRef}`,
    ].join('\n'),
  };
}

/** Email Taiwo (cc Ali) that a transition offer was paid. Never throws. */
export async function notifyTransitionPaid(info: TransitionPaidInfo, deps: NotifyDeps = defaultNotifyDeps): Promise<'sent' | 'failed'> {
  try {
    let to = DEFAULT_TRANSITION_ALERT_TO;
    try {
      const raw = await deps.read(TRANSITION_ALERT_TO_KEY);
      if (typeof raw === 'string' && raw.includes('@')) to = raw;
    } catch (err: any) {
      // Fall back to the default recipients; the send below still runs.
      warn('transition_offer_alert_to_read_failed', 'UpstreamUnavailable', { message: String(err?.message || '').slice(0, 200) });
    }
    const { title, description } = transitionPaidMessage(info);
    await deps.send(to, title, description);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'transition_offer_paid_notified', outcome: 'success', context: { enrollment_id: info.enrollmentId, payment_ref: info.paymentRef } }));
    return 'sent';
  } catch (err: any) {
    warn('transition_offer_paid_notify_failed', 'UpstreamUnavailable', { enrollment_id: info.enrollmentId, payment_ref: info.paymentRef, message: String(err?.message || '').slice(0, 200) });
    return 'failed';
  }
}
