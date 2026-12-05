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
/*  plain message naming who to contact; staff get an alert that NAMES  */
/*  the buyer, once per buyer per 6-hour window, at most               */
/*  MAX_ALERTS_PER_WINDOW per window (persisted in system_settings, so */
/*  a restart or a second container does not re-alert).                */
/*                                                                     */
/*  Why per buyer (2026-12-04): the first version sent one anonymous   */
/*  alert per window. Two members tried to pay on Dec 4 during the     */
/*  block; staff got "a member tried" twice and could not tell who, so */
/*  unless the buyer emailed Taiwo the sale was simply lost. Each      */
/*  alert is now one person to follow up with.                          */
/*                                                                     */
/*  Failure modes handled: alert send failure (logged, never breaks the */
/*  checkout response); settings read/write failure (logged, alert is   */
/*  skipped rather than spammed); a big outage (capped per window).     */
/*  Not handled: two checkouts racing in the same millisecond may both  */
/*  alert (claim-then-send narrows it).                                 */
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

/** At most this many outage alerts per window, however many people try to pay. */
export const MAX_ALERTS_PER_WINDOW = 10;
/** Window key for a failure with no known buyer. */
export const ANONYMOUS_BUYER_KEY = '_anonymous';

/** Who tried to pay. Sent to staff only, never logged (the log carries the enrollment id). */
export interface OutageBuyer {
  enrollmentId: string;
  name: string | null;
  email: string | null;
  plan: string;
}

/** When each window key last alerted: buyer enrollment id (or ANONYMOUS_BUYER_KEY) -> epoch ms. */
export type SentLedger = Record<string, number>;

export interface OutageAlertDeps {
  getSent(): Promise<SentLedger>;
  saveSent(sent: SentLedger): Promise<void>;
  send(to: string, title: string, description: string): Promise<void>;
  recipients(): string;
}

/**
 * Parse the stored setting. Accepts the original shape ({ last_sent_at }), which
 * becomes the anonymous key, so the deploy that ships this needs no migration.
 */
export function parseSentSetting(v: unknown): SentLedger {
  const out: SentLedger = {};
  if (!v || typeof v !== 'object') return out;
  const raw = v as { last_sent_at?: unknown; sent?: unknown };
  const legacy = Date.parse(String(raw.last_sent_at ?? ''));
  if (Number.isFinite(legacy)) out[ANONYMOUS_BUYER_KEY] = legacy;
  if (raw.sent && typeof raw.sent === 'object') {
    for (const [k, iso] of Object.entries(raw.sent as Record<string, unknown>)) {
      const t = Date.parse(String(iso));
      if (Number.isFinite(t)) out[k] = t;
    }
  }
  return out;
}

const defaultDeps: OutageAlertDeps = {
  async getSent() {
    const { getSetting } = await import('../settingsService');
    return parseSentSetting(await getSetting(CHECKOUT_OUTAGE_SETTING_KEY));
  },
  async saveSent(sent) {
    const { setSetting } = await import('../settingsService');
    const iso: Record<string, string> = {};
    for (const [k, t] of Object.entries(sent)) iso[k] = new Date(t).toISOString();
    const latest = Math.max(0, ...Object.values(sent));
    await setSetting(CHECKOUT_OUTAGE_SETTING_KEY, { last_sent_at: new Date(latest).toISOString(), sent: iso });
  },
  async send(to, title, description) {
    const { sendAlertEmail } = await import('../emailService');
    await sendAlertEmail(to, { type: 'critical', severity: 5, title, description, impact_area: 'billing', source_type: 'checkout' });
  },
  recipients: () => process.env.CHECKOUT_OUTAGE_ALERT_TO || DEFAULT_OUTAGE_ALERT_TO,
};

export type OutageAlertResult = 'sent' | 'suppressed' | 'failed';

/** The alert text. Pure, so the wording is pinned by tests. */
export function outageAlertText(buyer: OutageBuyer | null): { title: string; description: string } {
  if (!buyer) {
    return {
      title: 'Checkout is down: buyers cannot pay',
      description:
        'A member just tried to start a subscription checkout and PaySimple did not respond (blocked, timed out or unavailable). ' +
        'They were told to email Taiwo for a secure payment link. Send invoices from the PaySimple dashboard until checkout works again.',
    };
  }
  const who = [buyer.name || 'A member', buyer.email ? `(${buyer.email})` : ''].filter(Boolean).join(' ');
  return {
    title: `Checkout is down: ${buyer.name || 'a member'} could not pay`,
    description:
      `${who} just tried to start the ${buyer.plan} checkout and PaySimple did not respond (blocked, timed out or unavailable). ` +
      `Nothing was charged. They were told to email Taiwo for a secure payment link; if they have not, send them a PaySimple invoice for the ${buyer.plan} plan. ` +
      `Enrollment: ${buyer.enrollmentId}. You get one alert per person per 6 hours.`,
  };
}

/**
 * Record a checkout that failed because payments are down. Emails staff once per buyer
 * per window, at most MAX_ALERTS_PER_WINDOW per window. Never throws: the buyer's
 * response must not depend on the alert.
 */
export async function noteCheckoutOutage(
  nowMs: number = Date.now(),
  deps: OutageAlertDeps = defaultDeps,
  buyer: OutageBuyer | null = null,
): Promise<OutageAlertResult> {
  const key = buyer?.enrollmentId || ANONYMOUS_BUYER_KEY;
  // Every failed attempt is logged with the enrollment id (never the email), so a
  // suppressed one can still be found afterwards.
  console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'checkout_outage_buyer', outcome: 'failure', error_class: 'UpstreamUnavailable', context: { enrollment_id: buyer?.enrollmentId ?? null, plan: buyer?.plan ?? null } }));
  try {
    const sent: SentLedger = {};
    for (const [k, t] of Object.entries(await deps.getSent())) if (nowMs - t < CHECKOUT_OUTAGE_WINDOW_MS) sent[k] = t;
    if (sent[key] !== undefined) return 'suppressed';
    if (Object.keys(sent).length >= MAX_ALERTS_PER_WINDOW) return 'suppressed';
    // Claim before sending, so the same buyer retrying a moment later is suppressed.
    sent[key] = nowMs;
    await deps.saveSent(sent);
    const { title, description } = outageAlertText(buyer);
    const to = deps.recipients().split(',').map((s) => s.trim()).filter(Boolean);
    for (const addr of to) await deps.send(addr, title, description);
    console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'checkout_outage_alert', outcome: 'success', context: { recipients: to.length, enrollment_id: buyer?.enrollmentId ?? null } }));
    return 'sent';
  } catch (err: any) {
    console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'checkout_outage_alert', outcome: 'failure', error_class: err?.name || 'UnknownError', context: { message: String(err?.message || '').slice(0, 200) } }));
    return 'failed';
  }
}
