/* ------------------------------------------------------------------ */
/*  Checkout outage: tell the buyer plainly, tell Ali + Taiwo once.     */
/*                                                                     */
/*  Why: on 2026-12-03, during the Open House, PaySimple's Cloudflare   */
/*  refused every call from our server. Three to four people tried to   */
/*  pay; each saw "Could not start checkout right now" and nobody on    */
/*  staff knew until a WhatsApp screenshot arrived. The raw PaySimple   */
/*  error body was also returned to the browser.                        */
/*                                                                     */
/*  What: a failure that is the payment provider's (blocked, timed out, */
/*  5xx, network) is a `payments_unavailable` outage. The buyer gets a  */
/*  plain message naming who to contact; staff get ONE alert email per  */
/*  6-hour window (persisted in system_settings, so a restart or a      */
/*  second container does not re-alert).                                */
/*                                                                     */
/*  Failure modes handled: alert send failure (logged, never breaks the */
/*  checkout response); settings read/write failure (logged, alert is   */
/*  skipped rather than spammed). Not handled: two checkouts racing in  */
/*  the same millisecond may both alert (claim-then-send narrows it).   */
/* ------------------------------------------------------------------ */
import { PaySimpleError } from '../paysimpleErrors';
import { isCloudflareBlock } from '../paysimpleBlockGuard';

export const CHECKOUT_OUTAGE_SETTING_KEY = 'checkout_outage_alert';
export const CHECKOUT_OUTAGE_WINDOW_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_OUTAGE_ALERT_TO = 'ali@colaberry.com,taiwo@colaberry.com';

/** What the buyer sees. No upstream detail, ever. */
export const PAYMENTS_UNAVAILABLE_MESSAGE =
  'Our payment system is not responding right now, so checkout could not start. ' +
  'Nothing was charged. Please email Taiwo at taiwo@colaberry.com and she will send you a secure payment link today.';

/** What the buyer sees for any other checkout failure. Also no upstream detail. */
export const CHECKOUT_FAILED_MESSAGE = 'Could not start checkout right now. Nothing was charged. Please try again in a few minutes.';

const NETWORK_CODES = /\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|fetch failed)\b/i;

/** True when the failure is the payment provider being unreachable, not a problem with this buyer's request. */
export function isPaymentsOutage(err: unknown): boolean {
  if (err instanceof PaySimpleError) {
    if (err.errorClass === 'UpstreamUnavailable' || err.errorClass === 'TimeoutError') return true;
    if (err.status === 403 && isCloudflareBlock(403, err.message)) return true;
    return false;
  }
  const msg = String((err as any)?.message || '') + ' ' + String((err as any)?.code || '');
  return NETWORK_CODES.test(msg);
}

export interface OutageAlertDeps {
  getLastSentAt(): Promise<number | null>;
  claim(nowMs: number): Promise<void>;
  send(to: string, title: string, description: string): Promise<void>;
  recipients(): string;
}

const defaultDeps: OutageAlertDeps = {
  async getLastSentAt() {
    const { getSetting } = await import('../settingsService');
    const v = await getSetting(CHECKOUT_OUTAGE_SETTING_KEY);
    const t = v && typeof v === 'object' ? Date.parse(v.last_sent_at) : NaN;
    return Number.isFinite(t) ? t : null;
  },
  async claim(nowMs) {
    const { setSetting } = await import('../settingsService');
    await setSetting(CHECKOUT_OUTAGE_SETTING_KEY, { last_sent_at: new Date(nowMs).toISOString() });
  },
  async send(to, title, description) {
    const { sendAlertEmail } = await import('../emailService');
    await sendAlertEmail(to, { type: 'critical', severity: 5, title, description, impact_area: 'billing', source_type: 'checkout' });
  },
  recipients: () => process.env.CHECKOUT_OUTAGE_ALERT_TO || DEFAULT_OUTAGE_ALERT_TO,
};

export type OutageAlertResult = 'sent' | 'suppressed' | 'failed';

/**
 * Record a checkout that failed because payments are down. Emails staff at most once
 * per window. Never throws: the buyer's response must not depend on the alert.
 */
export async function noteCheckoutOutage(nowMs: number = Date.now(), deps: OutageAlertDeps = defaultDeps): Promise<OutageAlertResult> {
  try {
    const last = await deps.getLastSentAt();
    if (last !== null && nowMs - last < CHECKOUT_OUTAGE_WINDOW_MS) return 'suppressed';
    // Claim the window before sending, so a second failing checkout a moment later is suppressed.
    await deps.claim(nowMs);
    const title = 'Checkout is down: buyers cannot pay';
    const description =
      'A member just tried to start a subscription checkout and PaySimple did not respond (blocked, timed out or unavailable). ' +
      'They were told to email Taiwo for a secure payment link. Send invoices from the PaySimple dashboard until checkout works again. ' +
      'You will not get another alert for 6 hours.';
    const to = deps.recipients().split(',').map((s) => s.trim()).filter(Boolean);
    for (const addr of to) await deps.send(addr, title, description);
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'checkout_outage_alert', outcome: 'success', context: { recipients: to.length } }));
    return 'sent';
  } catch (err: any) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'checkout_outage_alert', outcome: 'failure', error_class: err?.name || 'UnknownError', context: { message: String(err?.message || '').slice(0, 200) } }));
    return 'failed';
  }
}
