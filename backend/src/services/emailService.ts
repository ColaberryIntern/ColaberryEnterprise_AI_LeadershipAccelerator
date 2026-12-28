import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { ticketReplyToHeader } from './emailReplyAddress';
import { getTestOverrides, getSetting, setSetting, getSettingUpdatedAt } from './settingsService';
import {
  isTestModeExpired, testModeAgeHours, TEST_MODE_MAX_AGE_HOURS,
} from './email/testModeWindow';
import { maybeRaiseTestModeAlarm, ALARM_SETTING_KEY } from './email/testModeAlarm';
import { blockedSendResult, type EmailPurpose } from './email/emailPurpose';
import { decideEmailSend, throwIfKillSwitchBlocked } from './email/emailSendVerdict';
import type { DigestData } from './digestService';
import { redactForLogs } from '../utils/piiRedaction';
import { sessionDayLabel } from './centralDate';
import { SessionReminderData, buildSessionReminderHtml, openHouseReminderSubject } from './email/sessionReminderEmail';
import { buildPortalAccessEmailHtml } from './email/portalAccessEmail';
import {
  buildEnterpriseInviteHtml, buildEnterpriseSignInHtml, buildEnterpriseWelcomeHtml,
  enterpriseInviteSubject, enterpriseSignInSubject, enterpriseWelcomeSubject,
} from './email/enterpriseClientEmails';
// Same shape as the two imports above: a template that owns its own layout and
// copy, kept out of this file so neither can inherit a change meant for the other.
import { buildExplorerWelcomeHtml, EXPLORER_WELCOME_SUBJECT } from './welcome/explorerWelcomeEmail';
import {
  CommunityDigestEmailData,
  DigestEvent,
  DigestMention,
  buildCommunityDigestHtml,
} from './email/communityDigestEmail';
import { isDev } from '../config/featureFlags';
import { decideDevEmailRouting } from './devEmailGuard';
import { buildLeadAlert, decideNotify, type AlertLead } from './leadAlertMessage';
import { membershipPitchLine } from './admissionsPricing';

// Prefer Mandrill SMTP relay when API key is set, fall back to generic SMTP
const transporter = env.mandrillApiKey
  ? nodemailer.createTransport({
      host: 'smtp.mandrillapp.com',
      port: 587,
      secure: false,
      auth: {
        user: 'apikey',
        pass: env.mandrillApiKey,
      },
    })
  : env.smtpUser && env.smtpPass
    ? nodemailer.createTransport({
        host: env.smtpHost,
        port: env.smtpPort,
        secure: env.smtpPort === 465,
        auth: {
          user: env.smtpUser,
          pass: env.smtpPass,
        },
      })
    : null;

/**
 * SECURITY (TBI audit P0-2): the global kill switch previously did NOT stop outbound email —
 * it only flipped a DB flag the send paths never read. Every send in this module now routes
 * through this guard, so an active kill switch actually blocks delivery.
 *
 * PURPOSE (stop-guard release 5): every caller names why it sends (`email/emailPurpose.ts`).
 * login, security, billing and internal-only staff mail never read the switch and keep working
 * during a stop; automated mail is blocked while the switch is on AND when it cannot be read
 * (fail closed). Returns a SentMessageInfo-shaped stub when blocked, with `response`
 * `blocked_by_kill_switch` or `blocked_by_kill_switch_unreadable` and an empty messageId: a
 * caller must read that as NOT sent (`readSendOutcome`, `killSwitchBlockCause`).
 */
export async function guardedSendMail(
  options: nodemailer.SendMailOptions,
  purpose: EmailPurpose,
): Promise<nodemailer.SentMessageInfo> {
  // BRAND PREFLIGHT (Component E): MEASURED, DELIBERATELY NOT YET ENABLED.
  //
  // This is the one transport chokepoint for all 30 senders in this file plus
  // four external riders, so the single call below would gate every one of
  // them. It stays commented because enabling it today refuses real mail whose
  // copy this file does not own, and would not boot in production at all.
  //
  // Three blockers, each proved by a test that FAILS once it is cleared, so this
  // comment cannot go stale:
  //   1 DEPLOY  mandrillPreflight is .js, tsconfig sets no allowJs, and the image
  //             ships only dist/ - a require here would not resolve in production.
  //   2 COPY    services/leadAlertMessage.ts:97
  //   3 COPY    services/internship/internshipEmails.ts:107,121,138,152,162
  //
  // Full reasoning, the measurement behind it and the enablement checklist:
  // services/__tests__/emailServiceBrandPreflight.test.ts
  //
  // validateBeforeSend(options.html ?? '', options.text ?? '');

  // EVERY MESSAGE LEAVES WITH A SENDER.
  //
  // 2026-11-11: Sohail filed three bug reports from the Marketing composer. All three
  // returned 201 and logged `outcome: "success"`, and not one was delivered or even
  // appeared in Mandrill's message log. The cause was one absent field. With no `from`,
  // nodemailer hands Mandrill an EMPTY envelope sender; Mandrill answers
  // `250 2.0.0 Ok: queued as ...`, which is why the send looked successful, and then
  // discards a message it cannot attribute to a sending domain. Proved by sending the
  // same mail twice from production, once without `from` and once with it: only the
  // second reached the message log.
  //
  // THE DEFAULT LIVES HERE, not at the call sites. Five senders had the same omission -
  // the Marketing bug report, the Gov Studio's report button, and all three internship
  // nudge senders - and a sixth written next month would inherit the bug too. This is
  // the one chokepoint every sender in this file already passes through.
  if (!options.from) {
    const fallback = (env.emailFrom || '').trim();
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: fallback ? 'warn' : 'error',
      service: 'backend',
      event: 'email.from_missing',
      outcome: fallback ? 'success' : 'failure',
      error_class: 'MissingFromAddress',
      context: {
        subject: String(options.subject ?? '').slice(0, 120),
        // The repaired value, so a log reader can tell a defaulted send from a
        // configured one. This is our own role address, never a recipient's.
        applied: fallback || null,
        note: fallback
          ? 'Caller passed no from address; defaulted. Fix the caller.'
          : 'Caller passed no from address AND env.emailFrom is empty - the relay will drop this send.',
      },
    }));
    if (fallback) options = { ...options, from: fallback };
  }

  const verdict = await decideEmailSend(purpose, options);
  if (!verdict.send) {
    const to = Array.isArray(options.to) ? options.to.join(',') : String(options.to ?? '');
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'backend',
      event: 'email.blocked_by_kill_switch', outcome: 'partial', error_class: 'AutomatedSendBlocked',
      context: { purpose, cause: verdict.cause, to: redactForLogs(to), subject: String(options.subject ?? '').slice(0, 120) },
    }));
    return {
      messageId: '',
      accepted: [],
      rejected: to ? [to] : [],
      pending: [],
      response: verdict.response,
      envelope: { from: '', to: [] },
    } as unknown as nodemailer.SentMessageInfo;
  }
  // Environment backstop. Every send in this file funnels through here, so this
  // is the one place that can guarantee a dev process cannot reach a real
  // address regardless of database state — see devEmailGuard.ts for why a
  // settings row alone was not enough.
  const routed = await applyDevEmailGuard(options);
  if (!routed) {
    const to = Array.isArray(options.to) ? options.to.join(',') : String(options.to ?? '');
    return {
      messageId: '',
      accepted: [],
      rejected: to ? [to] : [],
      pending: [],
      response: 'blocked_by_dev_email_guard',
      envelope: { from: '', to: [] },
    } as unknown as nodemailer.SentMessageInfo;
  }

  return transporter!.sendMail(routed);
}


/**
 * Apply the dev-environment guard, resolving the sink at call time.
 *
 * Returns the options to send, or null when the send must be blocked.
 *
 * Sink precedence is env-var first, DB setting second, deliberately: the guard
 * exists because a database value can vanish on a refresh, so the durable
 * source is checked ahead of the fragile one. If both are absent the send is
 * blocked rather than delivered.
 */
async function applyDevEmailGuard(
  options: nodemailer.SendMailOptions
): Promise<nodemailer.SendMailOptions | null> {
  if (!isDev) return options;

  let sink = (process.env.DEV_EMAIL_SINK || '').trim();
  if (!sink) {
    try {
      const test = await getTestOverrides();
      if (test.email) sink = test.email;
    } catch {
      // Settings unreadable — fall through with no sink, which fails closed.
    }
  }

  const decision = decideDevEmailRouting(options as any, sink || null, true);
  if (decision.action === 'block') {
    console.warn(
      `[Email] BLOCKED by dev guard — APP_ENV=dev with no DEV_EMAIL_SINK and no test_email setting. ` +
        `Refusing to send to ${redactForLogs(decision.originalRecipients)} (subject: ${options.subject ?? ''})`
    );
    return null;
  }
  if (decision.action === 'redirect') {
    console.warn(
      `[Email] DEV REDIRECT — ${redactForLogs(decision.originalRecipients)} -> ${redactForLogs(sink)} ` +
        `(subject: ${options.subject ?? ''})`
    );
    return decision.options as nodemailer.SendMailOptions;
  }
  return options;
}

async function resolveTestRedirect(): Promise<string | null> {
  try {
    const test = await getTestOverrides();
    if (!test.enabled || !test.email) return null;

    // EXPIRY (2026-10-17): a flag left on for 29 hours sent 579 emails to one
    // mailbox, including 35 portal access links. Test mode is now honoured only
    // while it is fresh; see services/email/testModeWindow.ts for the incident
    // and why the age comes from the settings row itself.
    const enabledAt = await getSettingUpdatedAt('test_mode_enabled');
    if (isTestModeExpired(enabledAt)) {
      console.warn(JSON.stringify({
        service: 'backend',
        level: 'warn',
        event: 'test_mode.expired_ignored',
        outcome: 'success',
        error_class: 'TestModeExpired',
        context: {
          age_hours: testModeAgeHours(enabledAt),
          max_age_hours: TEST_MODE_MAX_AGE_HOURS,
          note: 'test_mode_enabled is still true but is being IGNORED; mail is going to its real recipients',
        },
      }));
      return null;
    }
    // Test mode is live and fresh, and reaching this line proves it: a recipient is
    // about to be rewritten. Announce it ONCE per activation. Fire-and-forget, because
    // a safety message must never be able to delay or fail an email.
    void raiseTestModeAlarm(enabledAt, test.email);
    return test.email;
  } catch {
    // If settings DB fails, don't block email sending
  }
  return null;
}

/**
 * Wire the alarm decision to real storage and a real send. Kept out of
 * `resolveTestRedirect` so the hot path stays readable and the decision stays
 * unit-testable without a database.
 *
 * THE ALARM DOES NOT GO THROUGH `resolveEmailRecipient`, and that is the entire point:
 * test mode is applied by each SENDER calling that function, not by the transport, so
 * going straight to `guardedSendMail` means the alarm cannot be redirected into the
 * mailbox it is complaining about. In the 2026-10-16 incident every alert that should
 * have reported the problem was swallowed exactly that way.
 *
 * Release 5: this is `staff` mail, so the kill switch no longer suppresses it while every
 * admin recipient is internal (INTERNAL_EMAIL_DOMAINS). An outside recipient makes it
 * `automated`, and a stop still holds it.
 */
async function raiseTestModeAlarm(enabledAt: Date | null, sink: string): Promise<void> {
  await maybeRaiseTestModeAlarm(enabledAt, sink, TEST_MODE_MAX_AGE_HOURS, {
    getLastAlarmedFor: async () => (await getSetting(ALARM_SETTING_KEY)) || null,
    recordAlarmed: async (marker) => { await setSetting(ALARM_SETTING_KEY, marker); },
    send: async (message) => {
      console.warn(JSON.stringify({
        service: 'backend', level: 'warn', event: 'test_mode.alarm_raised', outcome: 'success',
        context: { sink: redactForLogs(sink), enabled_at: enabledAt ? enabledAt.toISOString() : null },
      }));
      await guardedSendMail({
        from: env.emailFrom,
        to: await getAdminRecipients(),
        subject: message.subject,
        html: message.html,
        text: message.text,
      }, 'staff');
    },
  });
}

/**
 * The mailbox an email addressed to `intended` will actually be delivered to.
 *
 * Test mode does not suppress sends, it rewrites the recipient \u2014 so several
 * distinct intended recipients can collapse into a single mailbox. Any caller
 * that dedups "one email per recipient" must dedup on THIS address, not on the
 * intended one, or it will still deliver one copy per intended recipient into
 * the same inbox.
 */
export async function resolveDeliveryAddress(intended: string): Promise<string> {
  return (await resolveTestRedirect()) ?? intended;
}

/**
 * `neverRedirect` exempts a send from test mode entirely.
 *
 * It exists for one class of mail: a message that CARRIES A CREDENTIAL. A
 * portal access link is a bearer token — whoever opens it is signed in as that
 * student. Redirecting it does two things at once, and both are bad: the
 * student cannot log in, and their working login lands in somebody else's
 * inbox. That is a security property, not a delivery preference, so it is not
 * left to whether a flag happens to be on.
 *
 * Non-credential mail (digests, reminders, reports) still redirects, which is
 * the whole point of test mode.
 */
export async function resolveEmailRecipient(
  intended: string,
  subject: string,
  options?: { neverRedirect?: boolean }
): Promise<{ to: string; subject: string }> {
  if (options?.neverRedirect) return { to: intended, subject };
  const redirect = await resolveTestRedirect();
  if (redirect) {
    console.log(`[Email] TEST MODE: redirecting from ${redactForLogs(intended)} to ${redactForLogs(redirect)}`);
    return { to: redirect, subject: `[TEST \u2192 ${intended}] ${subject}` };
  }
  return { to: intended, subject };
}

async function getAdminRecipients(): Promise<string> {
  try {
    const adminEmails = await getSetting('admin_notification_emails');
    if (adminEmails && adminEmails.trim()) return adminEmails.trim();
  } catch {
    // Fall back to env.emailFrom
  }
  return env.emailFrom;
}

/**
 * Gov-pursuit sweep recipient. Prefers the dedicated `gov_pursuit_notification_email` setting (the DRI alone),
 * and falls back to the shared `admin_notification_emails` list when that setting is unset or empty — so clearing
 * the setting safely restores the previous behaviour.
 */
async function getGovPursuitRecipient(): Promise<string> {
  try {
    const dedicated = await getSetting('gov_pursuit_notification_email');
    if (typeof dedicated === 'string' && dedicated.trim()) return dedicated.trim();
  } catch {
    // fall through to the shared admin list
  }
  return getAdminRecipients();
}

/**
 * Gov pursuit daily-sweep notification. Goes to the gov-pursuit recipient (the dedicated
 * `gov_pursuit_notification_email` setting, else the shared `admin_notification_emails`). The sweep composes the
 * HTML; this is the one send path, routed through resolveEmailRecipient (test-mode safe) and guardedSendMail (the
 * single transport chokepoint). Used only by the dark govOpportunitySweep job.
 */
export async function sendGovOpportunitySweepEmail(data: { subject: string; html: string }): Promise<void> {
  const to = await getGovPursuitRecipient();
  const r = await resolveEmailRecipient(to, data.subject);
  await guardedSendMail({
    from: `"Colaberry Gov Pursuit" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html: data.html,
  }, 'staff');
}

export interface PreRenderedEmail {
  to: string;
  subject: string;
  /** The exact bytes to transmit. Nothing in this function modifies them. */
  html: string;
  /** OH1h: where a reply goes (Maya's address on the Mandrill inbound domain, so the answer threads back to her). */
  replyTo?: string;
  /** The From display name; the address is always `env.emailFrom`. Absent = "Maya - Colaberry Admissions". */
  fromName?: string;
}

export interface PreRenderedEmailResult {
  ok: boolean;
  messageId?: string;
  error?: string;
  errorClass?: string;
}

/**
 * Send a message that was composed and REVIEWED somewhere else.
 *
 * Every other sender in this file builds its own HTML from parameters. This one deliberately
 * cannot: it exists for Maya's outbound approval queue, where the bytes were rendered at
 * compose time, shown to Ali, hashed, and must now be transmitted unchanged. A template here
 * would mean the message Ali approved and the message that left were assembled by different
 * code at different times, which is the exact defect the queue exists to prevent.
 *
 * So there is no template, no interpolation and no document lookup below. `html` goes to the
 * provider as it arrived. The only thing applied is `resolveEmailRecipient`, which is the test
 * redirect: in test mode the mail goes to the test mailbox with the intended address in the
 * subject, and that must stay in force or a verification run would mail a real stranger.
 */
export async function sendPreRenderedEmail(params: PreRenderedEmail): Promise<PreRenderedEmailResult> {
  if (!transporter) {
    return { ok: false, error: 'SMTP is not configured', errorClass: 'SmtpNotConfigured' };
  }
  if (!params.html || params.html.trim().length === 0) {
    // An empty body is a contract violation, not a send. The queue refuses to store one, so
    // reaching here means something bypassed it.
    return { ok: false, error: 'Refusing to send an empty message', errorClass: 'ContractViolation' };
  }
  const r = await resolveEmailRecipient(params.to, params.subject);
  // Re-cleaned here: this is a header, and the caller's value is configuration, not trusted.
  const fromName = String(params.fromName ?? '').replace(/["<>\r\n\\]/g, '').trim() || 'Maya - Colaberry Admissions';
  try {
    const info = await guardedSendMail({
      from: `"${fromName}" <${env.emailFrom}>`,
      to: r.to,
      subject: r.subject,
      html: params.html,
      text: htmlToPlainText(params.html),
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    }, 'automated');
    // Release 5 fix B1: a blocked stub used to come back as ok:true with an empty
    // messageId, and the ledger recorded it as sent.
    const blocked = blockedSendResult(info);
    if (blocked) return { ok: false, error: blocked.error, errorClass: blocked.errorClass };
    return { ok: true, messageId: String(info?.messageId ?? '') };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      errorClass: err instanceof Error ? err.constructor.name : 'UnknownSendError',
    };
  }
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '  - ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&rarr;/g, '->')
    .replace(/&mdash;/g, '--')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function emailHeaders(tag: string) {
  return {
    'List-Unsubscribe': `<mailto:${env.emailFrom}?subject=unsubscribe>`,
    'X-MC-Tags': tag,
  };
}

/* ── Training signup welcome (training.colaberry.com registrants) ───────────
 * Branded, transactional welcome sent by enterprise.colaberry.ai but styled +
 * addressed as the Colaberry Training team. Carries a one-click portal magic
 * link so a fresh registrant lands straight in their portal. From-address is a
 * Mandrill-verified colaberry.com sender (see env.trainingWelcomeFromEmail).
 */
export interface TrainingWelcomeData {
  to: string;
  fullName: string;
  portalLink: string;
  /**
   * Both optional and both ADDITIVE: absent means the standard welcome, rendered
   * exactly as it was before these existed. They exist for the 2026-10-23 recovery
   * send, where the message has to acknowledge that the person signed up days
   * earlier and never heard from us. A separate template would have meant a second
   * copy of a 60-line branded layout to keep in step with this one.
   */
  subjectOverride?: string;
  /** Replaces the opening paragraph. Plain text; escaped before rendering. */
  intro?: string;
  /**
   * Suppress the "Inside, you'll find everything you need" lead-in and its three
   * bullets. The recovery send needs this: that block is written to greet a brand
   * new registrant, and it reads badly above an apology to someone who signed up
   * three days ago and heard nothing.
   */
  hideHighlights?: boolean;
  /** An extra paragraph after the sign-in link. Plain text; escaped. */
  closing?: string;
  /**
   * Which welcome to render. Defaults to `standard`, so every existing caller is
   * unchanged, character for character.
   *
   * `explorer` is the landing-page / Open House funnel's first contact, and it is
   * a different MESSAGE rather than a restyling of this one: the standard welcome
   * greets somebody who enrolled in a program ("your seat is reserved", "what to
   * expect week one"), while an Explorer clicked an ad, gave an email, and now has
   * an account they did not explicitly ask for. Ali, 2026-11-10, on the rendered
   * original: "This is not the right message."
   *
   * Only the HTML and the default subject differ. Recipient resolution, the kill
   * switch, the Mandrill tag and the deliberate absence of List-Unsubscribe are
   * shared below, because those are properties of "a transactional welcome that is
   * also a login" and have nothing to do with which words it carries.
   */
  template?: 'standard' | 'explorer' | 'monday_build';
  /**
   * Release 5: the same email is a login for a fresh signup (`login`, keeps working
   * during a stop) and a bulk mailing for a recovery sweep (`automated`, stopped).
   * Required, so every caller decides.
   */
  purpose: 'login' | 'automated';
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface CommunityReplyEmailData {
  to: string;
  recipientName: string;
  actorName: string;
  preview: string;
  postId: string;
  onOwnPost: boolean;
  /** The comment id — the business event this mail is about. */
  eventId: string;
}

export function buildCommunityReplyHtml(data: CommunityReplyEmailData): string {
  const first = escapeHtml((data.recipientName || '').trim().split(/\s+/)[0] || 'there');
  const actor = escapeHtml(data.actorName || 'A classmate');
  const preview = escapeHtml(data.preview || '');
  const where = data.onOwnPost ? 'your post' : 'your comment';
  const link = `https://enterprise.colaberry.ai/portal/community?post=${encodeURIComponent(data.postId)}`;
  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${actor} replied to you</title></head>
<body style="margin:0; padding:0; background:#f7fafc;">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0;">${actor} replied to ${where} in the Colaberry community.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7fafc; padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px; width:100%; background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; font-family:'Segoe UI', system-ui, -apple-system, sans-serif;">
        <tr><td style="background:#ffffff; padding:24px 32px 20px; border-bottom:3px solid #1a365d;">
          <img src="https://enterprise.colaberry.ai/colaberry-logo-transparent.png" alt="Colaberry" width="150" style="display:block; width:150px; max-width:150px; height:auto; border:0;">
          <div style="color:#1a365d; font-size:12px; font-weight:600; letter-spacing:0.5px; margin-top:10px; text-transform:uppercase;">Community</div>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 16px; color:#1a365d; font-size:22px; font-weight:700; line-height:1.3;">${actor} replied to ${where}.</h1>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
            <tr><td style="background:#f6f7f8; border-left:3px solid #367895; border-radius:0 8px 8px 0; padding:14px 16px; color:#2d3748; font-size:15px; line-height:1.6;">${preview}</td></tr>
          </table>
          <p style="margin:0 0 22px; color:#2d3748; font-size:15px; line-height:1.6;">Hi ${first}, someone in your cohort took the time to answer you. Replying back is worth 2 points, and it keeps the thread alive for everyone reading it.</p>
          <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#FB2832; border-radius:8px;">
            <a href="${link}" style="display:inline-block; padding:13px 26px; color:#ffffff; font-size:15px; font-weight:700; text-decoration:none;">Read and reply</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:18px 32px 26px; border-top:1px solid #e2e8f0; color:#6b7280; font-size:12px; line-height:1.6;">
          You are getting this because someone replied to you in the Colaberry community.
          Turn these off any time in <a href="https://enterprise.colaberry.ai/portal/settings" style="color:#367895;">Settings &#8250; Preferences</a>.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * One email per reply, to the person who was replied to. Idempotency is carried
 * on the Mandrill metadata + tag keyed to the comment id, so a retry of the
 * caller cannot produce a second mail for the same comment.
 */
export async function sendCommunityReplyEmail(data: CommunityReplyEmailData): Promise<{ sent: boolean; messageId?: string }> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping community reply to:', redactForLogs(data.to));
    return { sent: false };
  }
  const subject = `${data.actorName} replied to ${data.onOwnPost ? 'your post' : 'your comment'}`;
  const r = await resolveEmailRecipient(data.to, subject);
  const html = buildCommunityReplyHtml(data);
  const fromHeader = `"Colaberry Community" <${env.trainingWelcomeFromEmail}>`;
  const info = await guardedSendMail({
    from: fromHeader,
    replyTo: fromHeader,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: {
      'X-MC-Tags': 'community-reply',
      // Per-event key: the same comment can never mail twice.
      'X-MC-Metadata': JSON.stringify({ comment_id: data.eventId }),
    },
  }, 'automated');
  const sent = Boolean(info.messageId);
  console.log(`[Email] Community reply ${sent ? 'sent' : 'BLOCKED (kill switch)'} to: ${redactForLogs(r.to)} | comment: ${data.eventId}`);
  return { sent, messageId: info.messageId };
}

export function buildTrainingWelcomeHtml(data: Omit<TrainingWelcomeData, 'purpose'>): string {
  // The Explorer welcome is its own layout and its own copy, in its own module.
  // Delegated at the top rather than branching through the body below, so the
  // standard template stays exactly the markup it has always been and neither
  // template can accidentally inherit a change meant for the other.
  if (data.template && data.template !== 'standard') {
    return buildExplorerWelcomeHtml({ fullName: data.fullName, portalLink: data.portalLink, door: data.template === 'monday_build' ? 'monday_build' : 'open_house' });
  }
  const firstName = (data.fullName || '').trim().split(/\s+/)[0] || 'there';
  const name = escapeHtml(firstName);
  const link = data.portalLink;
  // Escaped, because `intro` is caller-supplied prose that lands inside markup.
  // The recovery script passes a dated sentence built from a database value.
  const openingPara = data.intro
    ? escapeHtml(data.intro)
    : 'You just took the first real step toward building with AI, not just reading about it. Your seat is reserved and your learning portal is ready right now.';
  // Hoisted out of the literal so the standard send renders the SAME markup it
  // always did, character for character, rather than a reflowed near-copy.
  const highlights = data.hideHighlights ? '' : `<p style="margin:0 0 20px; color:#2d3748; font-size:16px; line-height:1.6;">
            Inside, you'll find everything you need to hit the ground running:
          </p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
            <tr><td style="padding:8px 0; color:#2d3748; font-size:15px; line-height:1.5;"><span style="color:#38a169; font-weight:700;">&#10003;</span>&nbsp; Your program roadmap and what to expect week one</td></tr>
            <tr><td style="padding:8px 0; color:#2d3748; font-size:15px; line-height:1.5;"><span style="color:#38a169; font-weight:700;">&#10003;</span>&nbsp; Hands-on projects you'll build and keep for your portfolio</td></tr>
            <tr><td style="padding:8px 0; color:#2d3748; font-size:15px; line-height:1.5;"><span style="color:#38a169; font-weight:700;">&#10003;</span>&nbsp; A clear path from where you are to a real AI-ready role</td></tr>
          </table>`;
  const closingPara = data.closing
    ? `<p style="margin:0 0 20px; color:#2d3748; font-size:15px; line-height:1.6;">
            ${escapeHtml(data.closing)}
          </p>`
    : '';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to Colaberry</title>
</head>
<body style="margin:0; padding:0; background:#f7fafc;">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0;">Your seat is ready. Step inside your Colaberry portal and get started.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7fafc; padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px; width:100%; background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; font-family:'Segoe UI', system-ui, -apple-system, sans-serif;">
        <!-- Header band: white with the Colaberry logo -->
        <tr><td style="background:#ffffff; padding:24px 32px 20px; border-bottom:3px solid #1a365d;">
          <img src="https://enterprise.colaberry.ai/colaberry-logo-transparent.png" alt="Colaberry" width="150" style="display:block; width:150px; max-width:150px; height:auto; border:0;">
          <div style="color:#1a365d; font-size:12px; font-weight:600; letter-spacing:0.5px; margin-top:10px; text-transform:uppercase;">AI Training &amp; Career Acceleration</div>
        </td></tr>
        <!-- Body -->
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 16px; color:#1a365d; font-size:24px; font-weight:700; line-height:1.25;">You're in, ${name}. Welcome to Colaberry.</h1>
          <p style="margin:0 0 16px; color:#2d3748; font-size:16px; line-height:1.6;">
            ${openingPara}
          </p>
          ${highlights}
          <!-- CTA -->
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
            <tr><td style="border-radius:6px; background:#e53e3e;">
              <a href="${link}" style="display:inline-block; padding:14px 32px; color:#ffffff; font-size:16px; font-weight:600; text-decoration:none; border-radius:6px;">Access Your Portal &rarr;</a>
            </td></tr>
          </table>
          <p style="margin:0 0 8px; color:#718096; font-size:13px; line-height:1.5;">
            Button not working? Copy and paste this secure link into your browser:
          </p>
          <p style="margin:0 0 20px; font-size:13px; line-height:1.5; word-break:break-all;">
            <a href="${link}" style="color:#2b6cb0;">${escapeHtml(link)}</a>
          </p>
          ${closingPara}
          <p style="margin:0; color:#718096; font-size:13px; line-height:1.5;">
            This sign-in link is unique to you and stays active for the next 30 days. We can't wait to see what you build.
          </p>
        </td></tr>
        <!-- Footer -->
        <tr><td style="padding:20px 32px; border-top:1px solid #e2e8f0; background:#f7fafc;">
          <div style="color:#1a365d; font-size:14px; font-weight:600;">The Colaberry Training Team</div>
          <div style="color:#718096; font-size:12px; line-height:1.5; margin-top:4px;">
            Colaberry &bull; AI Training, Architecture &amp; Career Acceleration<br>
            You received this because you registered at training.colaberry.com.
          </div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
  `.trim();
}

export async function sendTrainingWelcome(data: TrainingWelcomeData): Promise<{ sent: boolean; messageId?: string }> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping training welcome to:', redactForLogs(data.to));
    return { sent: false };
  }
  // An explicit override still wins. Otherwise each template brings its own
  // subject, because a subject written for "you enrolled" reads wrong above a
  // message about a two-minute video.
  const subject = data.subjectOverride
    || (data.template && data.template !== 'standard' ? EXPLORER_WELCOME_SUBJECT : 'Welcome to Colaberry: your AI journey starts now');
  // NEVER REDIRECTED: `portalLink` is built as /portal/verify?token=... by
  // enrollmentService, so this welcome email is also a login.
  const r = await resolveEmailRecipient(data.to, subject, { neverRedirect: true });
  const html = buildTrainingWelcomeHtml(data);
  const fromHeader = `"${env.trainingWelcomeFromName}" <${env.trainingWelcomeFromEmail}>`;
  const info = await guardedSendMail({
    from: fromHeader,
    replyTo: fromHeader,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    // Intentionally NO List-Unsubscribe header: this is a transactional welcome
    // (a login link), not a bulk/marketing send. The header both misrepresents the
    // message and trips inbox-manager "automation" hard rules that archive it out of
    // the inbox. Just the Mandrill tag for reporting.
    headers: { 'X-MC-Tags': 'training-welcome' },
  }, data.purpose);
  // guardedSendMail returns an empty messageId when the global kill switch blocks
  // the send — treat that as not-sent so callers can log/retry instead of assuming
  // delivery.
  const sent = Boolean(info.messageId);
  console.log(`[Email] Training welcome ${sent ? 'sent' : 'BLOCKED (kill switch)'} to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | rejected: ${info.rejected}`);
  return { sent, messageId: info.messageId };
}

interface EnrollmentConfirmationData {
  to: string;
  fullName: string;
  cohortName: string;
  startDate: string;
  coreDay: string;
  coreTime: string;
  optionalLabDay?: string;
}

export async function sendEnrollmentConfirmation(data: EnrollmentConfirmationData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured (SMTP_USER/SMTP_PASS missing). Skipping email to:', redactForLogs(data.to));
    console.log('[Email] Would have sent enrollment confirmation to:', redactForLogs(data.to), 'for cohort:', data.cohortName);
    return;
  }

  const r = await resolveEmailRecipient(data.to, 'Welcome to the Enterprise AI Leadership Accelerator');
  const html = buildConfirmationHtml(data);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('enrollment-confirmation'),
  }, 'billing');

  console.log(`[Email] Enrollment confirmation sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
}

interface InvoiceRequestConfirmationData {
  to: string;
  fullName: string;
  cohortName: string;
  startDate: string;
  coreDay: string;
  coreTime: string;
  optionalLabDay?: string;
}

export async function sendInvoiceRequestConfirmation(data: InvoiceRequestConfirmationData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping invoice confirmation to:', redactForLogs(data.to));
    return;
  }

  const r = await resolveEmailRecipient(data.to, 'Your Enrollment is Reserved - Complete Payment to Confirm');

  const formattedDate = new Date(data.startDate + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const html = `
    <div style="max-width:600px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#333;">
      <div style="background:#1a1a2e;padding:24px;text-align:center;">
        <h1 style="color:#fff;margin:0;font-size:22px;">Your Seat is Reserved</h1>
        <p style="color:#fbbf24;margin:8px 0 0;font-size:14px;font-weight:bold;">Payment Required to Confirm</p>
      </div>
      <div style="padding:24px;">
        <p>Hi ${data.fullName},</p>
        <p>Thank you for enrolling in the <strong>Enterprise AI Leadership Accelerator</strong>. Your seat has been temporarily reserved in <strong>${data.cohortName}</strong>.</p>

        <div style="background:#fff3cd;border:1px solid #ffc107;border-radius:8px;padding:16px;margin:20px 0;">
          <p style="margin:0;font-weight:bold;color:#856404;">Payment is required to confirm your spot.</p>
          <p style="margin:8px 0 0;color:#856404;">Due to limited capacity (max 15 per cohort), seats are only guaranteed once payment is received.</p>
        </div>

        <h3 style="color:#1a1a2e;margin-top:24px;">Your Cohort Details</h3>
        <ul style="line-height:1.8;">
          <li><strong>Cohort:</strong> ${data.cohortName}</li>
          <li><strong>Starts:</strong> ${formattedDate}</li>
          <li><strong>Core Sessions:</strong> ${data.coreDay} at ${data.coreTime}</li>
          ${data.optionalLabDay ? `<li><strong>Optional Lab:</strong> ${data.optionalLabDay}</li>` : ''}
        </ul>

        <h3 style="color:#1a1a2e;">Next Steps</h3>
        <ol style="line-height:2;">
          <li>Reply to this email with your preferred payment method (credit card, ACH, or PO number)</li>
          <li>Our team will process your payment or send a formal invoice</li>
          <li>Receive your enrollment confirmation and onboarding access</li>
        </ol>

        <p>If you'd prefer to pay immediately by credit card or ACH, visit <a href="https://enterprise.colaberry.ai/enroll" style="color:#2563eb;">our enrollment page</a> and select "Pay Now."</p>

        <p style="margin-top:24px;">Best regards,<br/><strong>Ali Muwwakkil</strong><br/>Colaberry Enterprise AI Division</p>
      </div>
      <div style="background:#f8f9fa;padding:16px;text-align:center;font-size:12px;color:#6c757d;">
        <p style="margin:0;">Colaberry Enterprise AI Division</p>
      </div>
    </div>
  `;

  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('invoice-request-confirmation'),
  }, 'billing');

  console.log(`[Email] Invoice request confirmation sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

interface InterestEmailData {
  to: string;
  fullName: string;
}

export async function sendInterestEmail(data: InterestEmailData): Promise<string> {
  const html = buildInterestHtml(data);
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping interest email to:', redactForLogs(data.to));
    return html;
  }

  const r = await resolveEmailRecipient(data.to, 'Your Enterprise AI Leadership Accelerator Details');
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('interest-email'),
  }, 'automated');
  // Release 5 fix B8: a held send throws, so the caller cannot log success or advance the lead.
  throwIfKillSwitchBlocked(info, 'interest_email');

  console.log(`[Email] Interest email sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
  return html;
}

interface ExecutiveOverviewEmailData {
  to: string;
  fullName: string;
}

export async function sendExecutiveOverviewEmail(data: ExecutiveOverviewEmailData): Promise<string> {
  const html = buildExecutiveOverviewHtml(data);
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping executive overview email to:', redactForLogs(data.to));
    return html;
  }

  const r = await resolveEmailRecipient(data.to, 'Your Executive AI Overview + ROI Framework');
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('executive-overview'),
  }, 'automated');
  throwIfKillSwitchBlocked(info, 'executive_overview_email');

  console.log(`[Email] Executive overview email sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
  return html;
}

interface HighIntentAlertData {
  name: string;
  company: string;
  title: string;
  email: string;
  phone: string;
  score: number;
  source: string;
}

export async function sendHighIntentAlert(data: HighIntentAlertData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping high-intent alert for:', redactForLogs(data.name));
    return;
  }

  const alertTo = await getAdminRecipients();
  const r = await resolveEmailRecipient(alertTo, `High-Intent Executive Lead: ${data.name} (Score: ${data.score})`);

  const html = buildHighIntentAlertHtml(data);
  const info = await guardedSendMail({
    from: `"Colaberry Lead Alert" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('high-intent-alert'),
  }, 'staff');

  console.log(`[Email] High-intent alert sent for: ${redactForLogs(data.name)} (score: ${data.score}) | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
}

export interface NewLeadAlertResult {
  sent: boolean;
  /** Always present when `sent` is false. The caller reports this rather than "ok". */
  reason?: string;
  messageId?: string;
  to?: string;
}

/**
 * Tell a human that a lead arrived.
 *
 * Unlike every other sender in this file, this one **returns whether it sent**. That is
 * the entire point of it existing: the routing action it replaces logged an intent and
 * returned `ok: true`, so the system reported a successful notification while sending
 * nothing, and any dashboard or operator reading that outcome believed it.
 *
 * It is an INTERNAL alert, so it deliberately does not run the lead-consent pipeline the
 * marketing senders use. Suppressing "a prospect contacted you" because that prospect is
 * unsubscribed from marketing would be the wrong gate on the wrong message.
 *
 * It never throws. Lead ingest must not fail because an alert could not go out — but the
 * failure must be reported, not swallowed, which is what the reason string is for.
 */
export async function sendNewLeadAlert(params: {
  lead: AlertLead;
  /** Overrides the admin recipients, so a routing rule can direct its own alerts. */
  recipients?: string | null;
  convertUrl?: string;
  alreadyNotified?: boolean;
}): Promise<NewLeadAlertResult> {
  let recipients = (params.recipients || '').trim();
  if (!recipients) {
    try {
      recipients = await getAdminRecipients();
    } catch {
      // Falls through to the no-recipient decision below, which names the problem.
      recipients = '';
    }
  }

  const decision = decideNotify({
    transporterConfigured: Boolean(transporter),
    recipients,
    alreadyNotified: Boolean(params.alreadyNotified),
  });
  if (!decision.send) return { sent: false, reason: decision.reason, to: decision.recipients || undefined };

  const alert = buildLeadAlert(params.lead, { convertUrl: params.convertUrl });

  try {
    const r = await resolveEmailRecipient(decision.recipients, alert.subject);
    const info = await guardedSendMail({
      from: `"New Lead" <${env.emailFrom}>`,
      replyTo: params.lead.email ? `"${params.lead.name || 'Lead'}" <${params.lead.email}>` : undefined,
      to: r.to,
      subject: r.subject,
      html: alert.html,
      text: alert.text,
      headers: emailHeaders('new-lead-alert'),
    }, 'staff');
    console.log(`[Email] New lead alert sent for lead ${params.lead.id} | msgId: ${info.messageId}`);
    return { sent: true, messageId: info.messageId, to: r.to };
  } catch (err: any) {
    // Reported, not swallowed. The caller turns this into ok:false.
    console.error('[Email] New lead alert FAILED:', {
      error_class: err?.name || 'UnknownError',
      message: err?.message,
      lead_id: params.lead.id,
    });
    return { sent: false, reason: `send_failed:${err?.name || 'UnknownError'}`, to: decision.recipients };
  }
}

interface SponsorshipKitEmailData {
  to: string;
  fullName: string;
  company: string;
  scoreTier: string;
}

export async function sendSponsorshipKitEmail(data: SponsorshipKitEmailData): Promise<void> {
  const html = buildSponsorshipKitHtml(data);

  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping sponsorship kit email to:', redactForLogs(data.to));
    return;
  }

  const r = await resolveEmailRecipient(data.to, 'Your Corporate Sponsorship Kit - Building the Internal AI Execution Engine');
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('sponsorship-kit'),
  }, 'automated');

  console.log(`[Email] Sponsorship kit email sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
}

function buildSponsorshipKitHtml(data: SponsorshipKitEmailData): string {
  const tierCopy = data.scoreTier === 'Executive Sponsor Likely'
    ? 'Based on your profile, your organization is well-positioned for corporate sponsorship. This kit provides the internal justification framework your leadership team needs.'
    : data.scoreTier === 'Needs Sponsor Education'
    ? 'This kit will help you build the internal case for AI leadership investment and guide conversations with your executive sponsor.'
    : 'This kit introduces the framework for positioning AI leadership development as a strategic investment within your organization.';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .cta-green { display: inline-block; background: #38a169; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
    ul li { margin-bottom: 8px; }
  </style>
</head>
<body>
  <h1>Your Corporate Sponsorship Kit</h1>

  <p>Dear ${data.fullName},</p>

  <p>Thank you for requesting the Corporate Sponsorship Kit for the Enterprise AI Leadership Accelerator. Attached below is your copy of <strong>"Building the Internal AI Execution Engine"</strong> - the executive framework for securing corporate sponsorship.</p>

  <div class="highlight">
    <strong>Your Sponsorship Readiness:</strong> ${data.scoreTier}<br>
    ${data.company ? `<strong>Organization:</strong> ${data.company}` : ''}
  </div>

  <p>${tierCopy}</p>

  <h2>What's Inside the Kit</h2>
  <ul>
    <li><strong>ROI Framework</strong> - Quantify the return on AI leadership development vs. traditional timelines</li>
    <li><strong>Budget Justification Template</strong> - Ready-to-use language for procurement and finance approval</li>
    <li><strong>Executive Summary Deck</strong> - One-page board-ready positioning of the investment</li>
    <li><strong>Sponsor Alignment Guide</strong> - How to identify and engage the right internal champion</li>
    <li><strong>Implementation Timeline</strong> - Phase-by-phase deployment roadmap</li>
  </ul>

  <p><a href="${env.frontendUrl}/assets/The_AI_Execution_Engine.pdf" class="cta">Download the Sponsorship Kit (PDF)</a></p>

  <h2>Ready to Nominate a Leader?</h2>
  <p>If you've identified who should participate, schedule a quick alignment call and we'll tailor the program to your organization's AI priorities.</p>

  <p><a href="${env.frontendUrl}/executive-overview/thank-you" class="cta-green">Schedule an Alignment Call</a></p>

  <div class="footer">
    <p><strong>Ali Muwwakkil</strong><br>
    Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

interface StrategyCallConfirmationData {
  to: string;
  name: string;
  scheduledAt: Date;
  timezone: string;
  meetLink: string;
  prepToken?: string;
}

export async function sendStrategyCallConfirmation(data: StrategyCallConfirmationData): Promise<string> {
  const html = buildStrategyCallConfirmationHtml(data);

  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping strategy call confirmation to:', redactForLogs(data.to));
    return html;
  }

  const r = await resolveEmailRecipient(data.to, 'Your Executive AI Strategy Call is Confirmed');
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('strategy-call-confirmation'),
  }, 'automated');

  console.log(`[Email] Strategy call confirmation sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
  return html;
}

export function buildStrategyCallConfirmationHtml(data: StrategyCallConfirmationData): string {
  const dateOptions: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: data.timezone,
    timeZoneName: 'short',
  };
  const formattedDate = new Intl.DateTimeFormat('en-US', dateOptions).format(data.scheduledAt);

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>Your Strategy Call is Confirmed</h1>

  <p>Dear ${data.name},</p>

  <p>Thank you for scheduling an Executive AI Strategy Call with Colaberry. Here are your call details:</p>

  <div class="highlight">
    <strong>Date & Time:</strong> ${formattedDate}<br>
    <strong>Duration:</strong> 30 minutes<br>
    <strong>Format:</strong> ${data.meetLink ? 'Google Meet (video call)' : 'Video call - meeting link will be sent separately'}
  </div>

  ${data.meetLink ? `<p><a href="${data.meetLink}" class="cta">Join Google Meet</a></p>` : ''}

  <p><strong>What to expect:</strong></p>
  <ul>
    <li>A focused discussion on your organization's AI readiness</li>
    <li>Architecture-first approach to AI deployment</li>
    <li>Personalized recommendations for your team's next steps</li>
  </ul>

  ${data.prepToken ? `<p><a href="${env.frontendUrl}/strategy-call-prep?token=${data.prepToken}" class="cta" style="background: #38a169;">Prepare for Your Call (5 min)</a></p>
  <p style="font-size: 14px; color: #718096;">Completing your prep form helps us personalize your strategy session and make the most of your 30 minutes.</p>` : ''}

  <p>If you need to reschedule, please reply to this email directly.</p>

  <div class="footer">
    <p><strong>Ali Muwwakkil</strong><br>
    Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

export interface IntelligenceBriefData {
  name: string;
  email: string;
  company: string;
  completionScore: number;
  aiMaturity: string;
  timeline: string;
  challenges: string[];
  tools: string[];
  budgetRange: string;
  evaluatingConsultants: boolean;
  priorityUseCase: string;
  specificQuestions: string;
  uploadedFileName: string | null;
  aiSynthesis: string | null;
  aiConfidenceScore: number | null;
  aiRecommendedFocus: string[] | null;
  leadId: number | null;
}

export async function sendIntelligenceBrief(data: IntelligenceBriefData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping intelligence brief for:', redactForLogs(data.name));
    return;
  }

  const alertTo = await getAdminRecipients();
  const r = await resolveEmailRecipient(alertTo, `Strategy Call Prep: ${data.name} (${data.company || 'No Company'}) - Score: ${data.completionScore}%`);

  const html = buildIntelligenceBriefHtml(data);
  const info = await guardedSendMail({
    from: `"Colaberry Strategy Intel" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('intelligence-brief'),
  }, 'staff');

  console.log(`[Email] Intelligence brief sent for: ${redactForLogs(data.name)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
}

function buildIntelligenceBriefHtml(data: IntelligenceBriefData): string {
  const scoreBg = data.completionScore >= 60 ? '#38a169' : data.completionScore >= 30 ? '#dd6b20' : '#e53e3e';
  const confidenceBg = (data.aiConfidenceScore || 0) >= 70 ? '#38a169' : (data.aiConfidenceScore || 0) >= 40 ? '#dd6b20' : '#e53e3e';

  let synthesisHtml = '';
  if (data.aiSynthesis) {
    try {
      const synth = JSON.parse(data.aiSynthesis);
      synthesisHtml = `
      <h2 style="color: #1a365d; font-size: 18px; margin-top: 24px;">AI Synthesis</h2>
      <div class="card">
        <div style="margin-bottom: 12px;">
          <strong>Executive Summary:</strong><br>${synth.executive_summary || 'N/A'}
        </div>
        ${synth.pain_points?.length ? `<div style="margin-bottom: 12px;"><strong>Pain Points:</strong><ul>${synth.pain_points.map((p: string) => `<li>${p}</li>`).join('')}</ul></div>` : ''}
        ${synth.recommended_topics?.length ? `<div style="margin-bottom: 12px;"><strong>Recommended Topics:</strong><ul>${synth.recommended_topics.map((t: string) => `<li>${t}</li>`).join('')}</ul></div>` : ''}
        <div style="margin-bottom: 12px;">
          <strong>Opportunity Assessment:</strong><br>${synth.opportunity_assessment || 'N/A'}
        </div>
        <div style="margin-bottom: 12px;">
          <strong>Suggested Approach:</strong><br>${synth.suggested_approach || 'N/A'}
        </div>
        ${synth.red_flags?.length ? `<div style="margin-bottom: 12px;"><strong style="color: #e53e3e;">Red Flags:</strong><ul>${synth.red_flags.map((r: string) => `<li>${r}</li>`).join('')}</ul></div>` : ''}
      </div>`;
    } catch {
      synthesisHtml = `<h2 style="color: #1a365d; font-size: 18px;">AI Synthesis</h2><div class="card"><p>${data.aiSynthesis}</p></div>`;
    }
  }

  const adminUrl = data.leadId ? `${env.frontendUrl}/admin/leads/${data.leadId}` : '';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 650px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 22px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 8px; padding: 16px; margin: 12px 0; }
    .badge { display: inline-block; color: white; padding: 3px 10px; border-radius: 12px; font-weight: bold; font-size: 14px; }
    .field { margin-bottom: 6px; }
    .field-label { color: #6c757d; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px; }
    .field-value { font-size: 15px; }
    .pill { display: inline-block; background: #e2e8f0; padding: 2px 8px; border-radius: 10px; font-size: 13px; margin: 2px; }
    ul { padding-left: 20px; }
    li { margin-bottom: 4px; }
  </style>
</head>
<body>
  <h1>Strategy Call Intelligence Brief</h1>

  <div style="display: flex; gap: 12px; margin-bottom: 16px;">
    <span class="badge" style="background: ${scoreBg};">Prep: ${data.completionScore}%</span>
    ${data.aiConfidenceScore !== null ? `<span class="badge" style="background: ${confidenceBg};">AI Confidence: ${data.aiConfidenceScore}%</span>` : ''}
    <span class="badge" style="background: #1a365d;">${data.aiMaturity || 'Unknown'}</span>
  </div>

  <div class="card">
    <div class="field">
      <div class="field-label">Name</div>
      <div class="field-value"><strong>${data.name}</strong></div>
    </div>
    <div class="field">
      <div class="field-label">Company</div>
      <div class="field-value">${data.company || 'Not provided'}</div>
    </div>
    <div class="field">
      <div class="field-label">Email</div>
      <div class="field-value"><a href="mailto:${data.email}">${data.email}</a></div>
    </div>
    <div class="field">
      <div class="field-label">Timeline</div>
      <div class="field-value">${data.timeline || 'Not specified'}</div>
    </div>
    <div class="field">
      <div class="field-label">Budget</div>
      <div class="field-value">${data.budgetRange || 'Not specified'} ${data.evaluatingConsultants ? '| Evaluating consultants' : ''}</div>
    </div>
    ${data.uploadedFileName ? `<div class="field"><div class="field-label">Uploaded Document</div><div class="field-value">${data.uploadedFileName}</div></div>` : ''}
  </div>

  <h2>Challenges</h2>
  <div>${data.challenges.map(c => `<span class="pill">${c}</span>`).join(' ')}</div>

  <h2>Current Tools</h2>
  <div>${data.tools.length > 0 ? data.tools.map(t => `<span class="pill">${t}</span>`).join(' ') : '<em>None listed</em>'}</div>

  ${data.priorityUseCase ? `<h2>Priority Use Case</h2><div class="card"><p>${data.priorityUseCase}</p></div>` : ''}

  ${data.specificQuestions ? `<h2>Questions for the Call</h2><div class="card"><p>${data.specificQuestions}</p></div>` : ''}

  ${data.aiRecommendedFocus?.length ? `<h2>Recommended Focus Areas</h2><div>${data.aiRecommendedFocus.map(f => `<span class="pill" style="background: #1a365d; color: white;">${f}</span>`).join(' ')}</div>` : ''}

  ${synthesisHtml}

  ${adminUrl ? `<p style="margin-top: 24px;"><a href="${adminUrl}" style="color: #1a365d; font-weight: 600;">View Lead in Admin Dashboard &rarr;</a></p>` : ''}
</body>
</html>
  `.trim();
}

function buildExecutiveOverviewHtml(data: ExecutiveOverviewEmailData): string {
  const enrollUrl = env.frontendUrl + '/enroll';
  const contactUrl = env.frontendUrl + '/ai-architect';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .urgency { background: #fff3cd; border: 1px solid #ffc107; padding: 12px 16px; border-radius: 6px; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>Your Executive AI Overview + ROI Framework</h1>

  <p>Dear ${data.fullName},</p>

  <p>Thank you for downloading the Executive AI Leadership Accelerator overview. Here's everything you need to evaluate this program for your organization.</p>

  <h2>Program at a Glance</h2>
  <div class="highlight">
    <strong>Format:</strong> 5-Day Executive AI Build Accelerator<br>
    <strong>Designed For:</strong> Directors, VPs, CTOs, and Technical Leaders<br>
    <strong>Investment:</strong> ${membershipPitchLine()}<br>
    <strong>Outcome:</strong> Working AI POC + Executive Deck + 90-Day Roadmap
  </div>

  <h2>What's Inside the Executive Overview</h2>
  <ul>
    <li><strong>ROI Framework:</strong> Calculate projected savings from internal AI capability vs. traditional timelines</li>
    <li><strong>Case Studies:</strong> Real enterprise implementations with measurable outcomes</li>
    <li><strong>Executive Templates:</strong> Board presentation deck, budget justification, and vendor evaluation frameworks</li>
    <li><strong>Program Curriculum:</strong> Day-by-day breakdown of what participants build</li>
  </ul>

  <h2>Why Leaders Choose This Program</h2>
  <ul>
    <li>Build a working AI Proof of Concept scoped to your organization - not toy demos</li>
    <li>Leave with an executive-ready presentation for stakeholder buy-in</li>
    <li>Design a 90-Day AI expansion roadmap with measurable milestones</li>
    <li>Access ongoing Enterprise AI Advisory Labs post-program</li>
  </ul>

  <div class="urgency">
    <strong>Next Cohort:</strong> Limited to 15 participants for personalized instruction. Seats are filling - secure your spot before enrollment closes.
  </div>

  <p><a href="${contactUrl}" class="cta">Schedule a 15-Minute Strategy Call</a></p>

  <p>Want to enroll directly? <a href="${enrollUrl}">Enroll now</a> to reserve your seat.</p>

  <p>Questions? Reply directly to this email - I read every response personally.</p>

  <div class="footer">
    <p><strong>Ali Muwwakkil</strong><br>
    Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

function buildHighIntentAlertHtml(data: HighIntentAlertData): string {
  const scoreBadgeColor = data.score > 80 ? '#dc3545' : data.score > 60 ? '#fd7e14' : '#6c757d';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #dc3545; font-size: 22px; }
    .card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 8px; padding: 20px; margin: 16px 0; }
    .score-badge { display: inline-block; background: ${scoreBadgeColor}; color: white; padding: 4px 12px; border-radius: 20px; font-weight: bold; font-size: 18px; }
    .field { margin-bottom: 8px; }
    .field-label { color: #6c757d; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; }
    .field-value { font-size: 16px; font-weight: 500; }
    .action { background: #fff3cd; border: 1px solid #ffc107; padding: 12px 16px; border-radius: 6px; margin-top: 16px; }
  </style>
</head>
<body>
  <h1>High-Intent Executive Lead</h1>
  <p>A high-scoring lead just submitted the Executive Overview form. Immediate follow-up recommended.</p>

  <div class="card">
    <div style="text-align: center; margin-bottom: 16px;">
      <span class="score-badge">Score: ${data.score}</span>
    </div>
    <div class="field">
      <div class="field-label">Name</div>
      <div class="field-value">${data.name}</div>
    </div>
    <div class="field">
      <div class="field-label">Company</div>
      <div class="field-value">${data.company || 'Not provided'}</div>
    </div>
    <div class="field">
      <div class="field-label">Title</div>
      <div class="field-value">${data.title || 'Not provided'}</div>
    </div>
    <div class="field">
      <div class="field-label">Email</div>
      <div class="field-value"><a href="mailto:${data.email}">${data.email}</a></div>
    </div>
    <div class="field">
      <div class="field-label">Phone</div>
      <div class="field-value">${data.phone || 'Not provided'}</div>
    </div>
    <div class="field">
      <div class="field-label">Source</div>
      <div class="field-value">${data.source || 'website'}</div>
    </div>
  </div>

  <div class="action">
    <strong>Recommended Action:</strong> Reach out within 1 hour. This lead shows strong buying signals - corporate email, executive title, and/or active evaluation timeline.
  </div>
</body>
</html>
  `.trim();
}

function buildInterestHtml(data: InterestEmailData): string {
  const enrollUrl = env.frontendUrl + '/enroll';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>Enterprise AI Leadership Accelerator</h1>

  <p>Dear ${data.fullName},</p>

  <p>Thank you for your interest in the Colaberry Enterprise AI Leadership Accelerator. Here's what makes this program unique:</p>

  <h2>Program Overview</h2>
  <div class="highlight">
    <strong>Duration:</strong> 3 weeks (6 core sessions + optional labs)<br>
    <strong>Format:</strong> Live, instructor-led with hands-on projects<br>
    <strong>Investment:</strong> ${membershipPitchLine()}<br>
    <strong>Outcome:</strong> Working AI Proof of Capability + Executive Presentation + 90-Day Roadmap
  </div>

  <h2>Who It's For</h2>
  <ul>
    <li>VPs, Directors, and Senior Managers leading AI strategy</li>
    <li>Technical leaders bridging business and engineering</li>
    <li>Executives building organization-wide AI capabilities</li>
  </ul>

  <h2>What You'll Build</h2>
  <ul>
    <li>A working AI Proof of Capability scoped to your organization's highest-priority use case</li>
    <li>An executive-ready presentation deck for stakeholder buy-in</li>
    <li>A 90-day AI expansion roadmap with measurable milestones</li>
  </ul>

  <p><a href="${enrollUrl}" class="cta">Enroll Now</a></p>

  <p>Want to discuss how this program fits your organization? Reply to this email to schedule a complimentary 15-minute strategy call.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

function buildConfirmationHtml(data: EnrollmentConfirmationData): string {
  const portalUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta-box { background: #1a365d; color: #ffffff; text-align: center; padding: 20px; border-radius: 8px; margin: 24px 0; }
    .cta-box a { display: inline-block; background: #38a169; color: #ffffff; text-decoration: none; padding: 12px 32px; border-radius: 6px; font-weight: 600; font-size: 16px; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    .step { display: flex; align-items: flex-start; margin-bottom: 12px; }
    .step-num { background: #1a365d; color: #fff; width: 28px; height: 28px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 14px; margin-right: 12px; flex-shrink: 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>Welcome to the Enterprise AI Leadership Accelerator</h1>

  <p>Dear ${data.fullName},</p>

  <p>Your enrollment has been confirmed - you're in! Here are your cohort details:</p>

  <div class="highlight">
    <strong>Cohort:</strong> ${data.cohortName}<br>
    <strong>Start Date:</strong> ${data.startDate}<br>
    <strong>Core Sessions:</strong> ${data.coreDay} at ${data.coreTime}<br>
    ${data.optionalLabDay ? `<strong>Optional Architecture Lab:</strong> ${data.optionalLabDay}<br>` : ''}
  </div>

  <h2>Get Started Now</h2>
  <p>Your Participant Portal is where you'll access session materials, submit assignments, and track your progress throughout the program. Once your account is activated by our team, here's how to sign in:</p>

  <div style="margin: 16px 0;">
    <div class="step"><span class="step-num">1</span><span>Go to your <a href="${portalUrl}/portal/login" style="color:#2b6cb0;font-weight:600;">Participant Portal</a></span></div>
    <div class="step"><span class="step-num">2</span><span>Enter the email address you enrolled with (<strong>${data.to}</strong>)</span></div>
    <div class="step"><span class="step-num">3</span><span>Check your inbox for a secure sign-in link - click it to access your dashboard</span></div>
  </div>

  <div class="cta-box">
    <p style="margin: 0 0 12px 0; font-size: 15px;">Ready to dive in?</p>
    <a href="${portalUrl}/portal/login">Go to Your Portal</a>
  </div>

  <h2>Before Your First Session</h2>
  <p>To hit the ground running, please prepare the following:</p>
  <ul>
    <!-- Claude Code is included on Anthropic's Pro plan; this said "Max or Team plan"
         until 2026-11-16, which overstated the cost by 5x and pointed at a Team plan
         Anthropic sells only for groups of two or more. See code.claude.com/docs/en/setup. -->
    <li><strong>A paid Anthropic plan with Claude Code</strong> - the Pro plan at $20/month covers it ($17/month paid annually)</li>
    <li><strong>Company-approved LLM API key</strong> (OpenAI, Anthropic, or equivalent)</li>
    <li><strong>GitHub account</strong> with repository creation access</li>
    <li><strong>1-page summary</strong> of your organization's current AI initiatives</li>
    <li><strong>2-3 AI use cases</strong> relevant to your role and organization</li>
  </ul>

  <p>Don't worry if you're still gathering these - you'll find detailed guidance in the portal once you're logged in.</p>

  <h2>What You'll Build</h2>
  <p>Over the next 3 weeks, you will build a working AI Proof of Capability, create an executive presentation deck, and design a 90-Day AI expansion roadmap - all scoped to your organization's highest-priority use case. This is hands-on, outcome-driven work that you can take back to your team immediately.</p>

  <p>Questions? Reach out anytime at <a href="mailto:info@colaberry.com" style="color:#2b6cb0;">info@colaberry.com</a>.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

/* ------------------------------------------------------------------ */
/*  Email Digest                                                       */
/* ------------------------------------------------------------------ */

export async function sendDigestEmail(data: DigestData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping digest email.');
    return;
  }

  const alertTo = await getAdminRecipients();
  const periodLabel = data.period === 'weekly' ? 'Weekly' : 'Daily';
  const dateStr = data.generatedAt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const subject = `${periodLabel} Admin Digest - ${dateStr}`;

  const r = await resolveEmailRecipient(alertTo, subject);
  const html = buildDigestHtml(data);

  const info = await guardedSendMail({
    from: `"Colaberry Admin Digest" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('admin-digest'),
  }, 'staff');

  console.log(`[Email] ${periodLabel} digest sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId} | accepted: ${info.accepted} | rejected: ${info.rejected}`);
}

function buildDigestHtml(data: DigestData): string {
  const periodLabel = data.period === 'weekly' ? 'Weekly' : 'Daily';
  const dateStr = data.generatedAt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  const fmtCurrency = (n: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(n);

  const fmtDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const sec = Math.round(secs % 60);
    return `${m}m ${sec}s`;
  };

  const pipelineLabels: Record<string, string> = {
    new_lead: 'New Lead', contacted: 'Contacted', meeting_scheduled: 'Meeting Scheduled',
    proposal_sent: 'Proposal Sent', negotiation: 'Negotiation', enrolled: 'Enrolled', lost: 'Lost',
  };
  const pipelineRows = Object.entries(data.pipeline)
    .map(([stage, count]) => `<tr><td style="padding:4px 8px;font-size:13px;">${pipelineLabels[stage] || stage}</td><td style="padding:4px 8px;font-size:13px;text-align:right;font-weight:600;">${count}</td></tr>`)
    .join('');

  const stallLabels: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High' };
  const atRiskRows = data.atRisk.length > 0
    ? data.atRisk.map(ar =>
        `<tr><td style="padding:4px 8px;font-size:13px;">${ar.leadName}</td><td style="padding:4px 8px;font-size:13px;">${ar.company}</td><td style="padding:4px 8px;font-size:13px;text-align:center;">${ar.score}</td><td style="padding:4px 8px;font-size:13px;">${stallLabels[ar.stall_risk] || ar.stall_risk}</td><td style="padding:4px 8px;font-size:13px;text-align:right;">${ar.days_since_last_activity}d</td></tr>`
      ).join('')
    : '';

  const appointmentItems = data.appointments.length > 0
    ? data.appointments.map(a => {
        const d = new Date(a.scheduled_at);
        const dt = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' +
                   d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        return `<li style="margin-bottom:6px;font-size:13px;"><strong>${a.title}</strong> -- ${a.lead_name} (${dt})</li>`;
      }).join('')
    : '';

  const actions: string[] = [];
  const highStalls = (data.opportunities.stall_counts?.high || 0) + (data.opportunities.stall_counts?.medium || 0);
  if (highStalls > 0) actions.push(`${highStalls} at-risk opportunit${highStalls === 1 ? 'y needs' : 'ies need'} follow-up`);
  if (data.revenue.pendingInvoice > 0) actions.push(`${data.revenue.pendingInvoice} pending invoice${data.revenue.pendingInvoice === 1 ? '' : 's'} need attention`);
  if (data.appointments.length > 0) actions.push(`${data.appointments.length} appointment${data.appointments.length === 1 ? '' : 's'} this week`);
  if (data.highIntentCount > 0) actions.push(`${data.highIntentCount} high-intent visitor${data.highIntentCount === 1 ? '' : 's'} detected`);

  const actionHtml = actions.length > 0
    ? actions.map(a => `<li style="margin-bottom:4px;font-size:13px;">${a}</li>`).join('')
    : '<li style="font-size:13px;color:#718096;">No urgent actions</li>';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 650px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 22px; margin-bottom: 4px; }
    h2 { color: #1a365d; font-size: 16px; margin-top: 24px; margin-bottom: 8px; border-bottom: 2px solid #e2e8f0; padding-bottom: 4px; }
    .subtitle { color: #718096; font-size: 13px; margin-bottom: 20px; }
    .kpi-grid { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 8px; }
    .kpi-box { background: #f7fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; flex: 1; min-width: 140px; }
    .kpi-label { font-size: 11px; color: #718096; text-transform: uppercase; letter-spacing: 0.5px; }
    .kpi-value { font-size: 20px; font-weight: 700; color: #1a365d; }
    .kpi-sub { font-size: 11px; color: #718096; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f7fafc; color: #4a5568; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; padding: 6px 8px; text-align: left; }
    .action-box { background: #fffbeb; border: 1px solid #fbbf24; border-radius: 8px; padding: 12px 16px; margin-top: 8px; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 13px; color: #718096; }
  </style>
</head>
<body>
  <h1>${periodLabel} Admin Digest</h1>
  <div class="subtitle">${dateStr}</div>

  <h2>Revenue &amp; Enrollments</h2>
  <div class="kpi-grid">
    <div class="kpi-box">
      <div class="kpi-label">Cash Collected</div>
      <div class="kpi-value" style="color:#38a169;">${data.cash ? fmtCurrency(data.cash.netCollected) : 'Unavailable'}</div>
      ${data.cash ? `<div class="kpi-sub">To date, after refunds (PaySimple). ${fmtCurrency(data.cash.mrr)} monthly recurring</div>` : ''}
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Paying Members</div>
      <div class="kpi-value" style="color:#3182ce;">${data.cash ? data.cash.payingToday : 'Unavailable'}</div>
      ${data.revenue.pendingInvoice > 0 ? `<div class="kpi-sub">${data.revenue.pendingInvoice} pending</div>` : ''}
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Seats Remaining</div>
      <div class="kpi-value" style="color:#805ad5;">${data.revenue.seatsRemaining}</div>
    </div>
  </div>

  <h2>Lead Pipeline</h2>
  <div class="kpi-grid">
    <div class="kpi-box">
      <div class="kpi-label">Total Leads</div>
      <div class="kpi-value">${data.leads.total}</div>
      <div class="kpi-sub">${data.leads.thisMonth} this month</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Conversion Rate</div>
      <div class="kpi-value">${data.leads.conversionRate}%</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">High Intent</div>
      <div class="kpi-value" style="color:#e53e3e;">${data.leads.highIntent}</div>
    </div>
  </div>
  ${pipelineRows ? `<table style="margin-top:8px;"><thead><tr><th>Stage</th><th style="text-align:right;">Count</th></tr></thead><tbody>${pipelineRows}</tbody></table>` : ''}

  <h2>Opportunity Highlights</h2>
  <div class="kpi-grid">
    <div class="kpi-box">
      <div class="kpi-label">Avg Score</div>
      <div class="kpi-value">${data.opportunities.avg_score}</div>
      <div class="kpi-sub">${data.opportunities.total_scored} scored</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Pipeline Value</div>
      <div class="kpi-value" style="color:#1a365d;">${fmtCurrency(data.opportunities.total_pipeline_value)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Weighted Forecast</div>
      <div class="kpi-value" style="color:#2b6cb0;">${fmtCurrency(data.forecast.weighted_pipeline_value)}</div>
      <div class="kpi-sub">${data.forecast.total_projected_enrollments.toFixed(1)} proj. enrollments</div>
    </div>
  </div>

  ${atRiskRows ? `
  <h2>At-Risk Opportunities</h2>
  <table>
    <thead><tr><th>Lead</th><th>Company</th><th style="text-align:center;">Score</th><th>Risk</th><th style="text-align:right;">Idle</th></tr></thead>
    <tbody>${atRiskRows}</tbody>
  </table>
  ` : ''}

  <h2>Visitor Engagement</h2>
  <div class="kpi-grid">
    <div class="kpi-box">
      <div class="kpi-label">Visitors (30d)</div>
      <div class="kpi-value">${data.visitors.total_visitors}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Sessions (30d)</div>
      <div class="kpi-value">${data.visitors.total_sessions}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Avg Duration</div>
      <div class="kpi-value">${fmtDuration(data.visitors.avg_session_duration)}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-label">Bounce Rate</div>
      <div class="kpi-value">${data.visitors.bounce_rate.toFixed(1)}%</div>
    </div>
  </div>

  ${appointmentItems ? `
  <h2>Upcoming Appointments</h2>
  <ul style="padding-left:20px;">${appointmentItems}</ul>
  ` : ''}

  <h2>Action Items</h2>
  <div class="action-box">
    <ul style="padding-left:20px;margin:0;">${actionHtml}</ul>
  </div>

  <div class="footer">
    <p><strong>Colaberry Enterprise AI Division</strong><br>
    AI Leadership | Architecture | Implementation | Advisory</p>
    <p style="font-size:11px;color:#a0aec0;">This is an automated digest. Configure frequency in Admin Settings.</p>
  </div>
</body>
</html>
  `.trim();
}
// --- Accelerator Session Emails ---

export async function sendSessionReminder(data: SessionReminderData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping session reminder to:', redactForLogs(data.to));
    return;
  }

  // Computed ONCE and threaded into the body, so the subject line and the banner
  // inside the email can never disagree about which day the class is — two
  // independent Date.now() reads could straddle midnight and do exactly that.
  const urgency = data.isOneHour
    ? 'Starting in 1 Hour'
    : sessionDayLabel(data.sessionDate, Date.now());
  // OH-6: "Session 0" is not a thing a reader should ever see.
  //
  // An Open House is stored with `session_number: 0` because it is not part of the
  // numbered curriculum, and this subject line would have told its attendees
  // "[Accelerator] Tomorrow: Session 0 - ... Open House". Numbered sessions are
  // unaffected: the prefix is dropped only when there is no real number to show.
  const sessionLabel = Number.isInteger(data.sessionNumber) && data.sessionNumber > 0
    ? `Session ${data.sessionNumber} - `
    : '';
  // OH1: an Open House goes to prospects, so it gets its own subject line (no
  // "[Accelerator]" prefix, no session number). See openHouseReminderSubject.
  const r = await resolveEmailRecipient(
    data.to,
    data.isOpenHouse
      ? openHouseReminderSubject(data, urgency)
      : `[Accelerator] ${urgency}: ${sessionLabel}${data.sessionTitle}`
  );
  const html = buildSessionReminderHtml(data, urgency);

  let info: any;
  try {
    info = await guardedSendMail({
      from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
      replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
      to: r.to,
      subject: r.subject,
      html,
      text: htmlToPlainText(html),
      headers: emailHeaders('accelerator-session-reminder'),
    }, 'automated');
  } catch (err: any) {
    // Log the failure before rethrowing. The scheduler's per-recipient .catch()
    // swallows this into a console line, so without a row here a failed reminder
    // leaves no queryable trace at all.
    await recordSessionReminderLog(data, r, urgency, null, err);
    throw err;
  }

  // guardedSendMail resolves with an empty messageId instead of throwing when a
  // guard stops the send (kill switch, or the dev-environment guard). Recording
  // that as 'sent' would put a delivery in communication_logs that never
  // happened — which defeats the point of the audit row. Same
  // Boolean(info.messageId) test the training-welcome sender already uses.
  const delivered = Boolean(info?.messageId);
  await recordSessionReminderLog(data, r, urgency, info, null, delivered);
  console.log(
    `[Email] Session reminder ${delivered ? 'sent' : `BLOCKED (${info?.response || 'guard'})`} to: ` +
      `${redactForLogs(r.to)} | msgId: ${info?.messageId || ''}`
  );
}

/**
 * Audit row for one session-reminder send.
 *
 * Added because the 2026-08-13 "Tomorrow"-on-the-day incident could not be
 * queried: `SELECT ... FROM communication_logs WHERE subject ILIKE '%Session 7%'`
 * returned zero rows for an email 55 people had received, so who-got-what had to
 * be reconstructed from Docker container timestamps and a git pull time. Every
 * other outbound channel in this codebase (admissions email/SMS/calls, alerts,
 * callbacks, the Mandrill webhooks) already writes here; session reminders were
 * the gap.
 *
 * NEVER throws. logCommunication() rethrows on failure by contract, and this runs
 * inside the send path — a DB hiccup must not turn a delivered email into a
 * thrown reminder, nor a failed one into a lost error. Audit is strictly
 * best-effort relative to delivery.
 */
async function recordSessionReminderLog(
  data: SessionReminderData,
  r: { to: string; subject: string },
  urgency: string,
  info: any | null,
  err: any | null,
  delivered: boolean = true
): Promise<void> {
  try {
    // Required lazily, NOT imported at the top of the file — do not "tidy" this
    // into a static import. communicationLogService imports ../models, which
    // loads the whole Sequelize model graph and constructs the connection at
    // module load. A static import therefore makes emailService unimportable
    // without a live DATABASE_URL, which immediately broke two existing suites
    // (emailService.digest, trainingWelcomeEmail) that mock ./config/env with no
    // databaseUrl. Same deferral pattern schedulerService uses for its heavier
    // service requires.
    const { logCommunication } = require('./communicationLogService');
    await logCommunication({
      channel: 'email',
      direction: 'outbound',
      // resolveEmailRecipient rewrites the recipient when the test-override
      // setting is on; recording which mode was in play is the difference
      // between "55 students were mailed" and "55 copies went to one inbox".
      delivery_mode: r.to === data.to ? 'live' : 'test_redirect',
      // 'blocked' is a third outcome, distinct from both: the message was never
      // handed to the transport (kill switch or dev guard). Collapsing it into
      // 'sent' would record a delivery that did not occur; collapsing it into
      // 'failed' would imply something went wrong when the block was deliberate.
      status: err ? 'failed' : delivered ? 'sent' : 'blocked',
      to_address: r.to,
      from_address: env.emailFrom,
      subject: r.subject,
      provider: 'smtp',
      provider_message_id: info?.messageId || null,
      error_message: err ? String(err?.message || err) : null,
      metadata: {
        email_type: 'accelerator-session-reminder',
        reminder_type: data.isOneHour ? '1h' : '24h',
        // The rendered day word, so a future "why did it say that?" is one query
        // rather than another forensic reconstruction.
        urgency_label: urgency,
        session_number: data.sessionNumber,
        session_date: data.sessionDate,
        start_time: data.startTime,
        intended_to: data.to,
      },
    });
  } catch (logErr: any) {
    console.error('[Email] Session reminder audit log failed:', logErr?.message);
  }
}

// buildSessionReminderHtml and SessionReminderData live in ./email/sessionReminderEmail.ts

interface MissedSessionData {
  to: string;
  fullName: string;
  sessionTitle: string;
  sessionNumber: number;
  sessionDate: string;
  recordingUrl: string | null;
  materialsJson: any[] | null;
  consecutiveMisses: number;
}

export async function sendMissedSessionEmail(data: MissedSessionData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping missed session email to:', redactForLogs(data.to));
    return;
  }

  const r = await resolveEmailRecipient(
    data.to,
    `[Accelerator] Missed Session ${data.sessionNumber}: ${data.sessionTitle} - Catch Up`
  );
  const html = buildMissedSessionHtml(data);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-missed-session'),
  }, 'automated');

  console.log(`[Email] Missed session email sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

function buildMissedSessionHtml(data: MissedSessionData): string {
  const materialsHtml = data.materialsJson?.length
    ? `<h2>Session Materials</h2><ul>${data.materialsJson.map((m: any) => `<li><a href="${m.url}">${m.title || m.url}</a></li>`).join('')}</ul>`
    : '';

  const warningHtml = data.consecutiveMisses >= 2
    ? `<div style="background: #fed7d7; border: 1px solid #fc8181; padding: 12px 16px; border-radius: 6px; margin: 16px 0;">
        <strong>Attendance Alert:</strong> You have missed ${data.consecutiveMisses} consecutive sessions. Consistent attendance is critical for program completion. Please reach out if you need support.
      </div>`
    : '';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    h2 { color: #1a365d; font-size: 18px; margin-top: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>Session ${data.sessionNumber} Recap: ${data.sessionTitle}</h1>

  <p>Dear ${data.fullName},</p>

  <p>We missed you at Session ${data.sessionNumber} on ${data.sessionDate}. Here is everything you need to catch up:</p>

  ${warningHtml}

  ${data.recordingUrl ? `<div class="highlight"><strong>Session Recording:</strong><br><a href="${data.recordingUrl}">Watch the recording</a></div>` : '<p><em>The session recording will be available shortly.</em></p>'}

  ${materialsHtml}

  <p>Please review the materials and complete any assignments before the next session. If you have questions, reply to this email.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

interface AbsenceAlertData {
  enrollmentName: string;
  enrollmentEmail: string;
  enrollmentCompany: string;
  cohortName: string;
  consecutiveMisses: number;
  missedSessions: string[];
}

export async function sendAbsenceAlert(data: AbsenceAlertData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping absence alert for:', redactForLogs(data.enrollmentName));
    return;
  }

  const alertTo = await getAdminRecipients();
  const r = await resolveEmailRecipient(
    alertTo,
    `[Accelerator Alert] ${data.enrollmentName} - ${data.consecutiveMisses} Consecutive Absences`
  );
  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #e53e3e; font-size: 22px; }
    .card { background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 8px; padding: 20px; margin: 16px 0; }
    .field { margin-bottom: 8px; }
    .field-label { color: #6c757d; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; }
    .field-value { font-size: 16px; font-weight: 500; }
    .action { background: #fff3cd; border: 1px solid #ffc107; padding: 12px 16px; border-radius: 6px; margin-top: 16px; }
  </style>
</head>
<body>
  <h1>Consecutive Absence Alert</h1>
  <p>A participant has missed ${data.consecutiveMisses} consecutive sessions. Intervention recommended.</p>

  <div class="card">
    <div class="field"><div class="field-label">Participant</div><div class="field-value">${data.enrollmentName}</div></div>
    <div class="field"><div class="field-label">Email</div><div class="field-value"><a href="mailto:${data.enrollmentEmail}">${data.enrollmentEmail}</a></div></div>
    <div class="field"><div class="field-label">Company</div><div class="field-value">${data.enrollmentCompany}</div></div>
    <div class="field"><div class="field-label">Cohort</div><div class="field-value">${data.cohortName}</div></div>
    <div class="field"><div class="field-label">Missed Sessions</div><div class="field-value">${data.missedSessions.join(', ')}</div></div>
  </div>

  <div class="action">
    <strong>Recommended Action:</strong> Reach out to the participant to discuss attendance and determine if support is needed. Consider scheduling a 1:1 check-in.
  </div>
</body>
</html>
  `.trim();

  const info = await guardedSendMail({
    from: `"Colaberry Accelerator Alert" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-absence-alert'),
  }, 'staff');

  console.log(`[Email] Absence alert sent for: ${redactForLogs(data.enrollmentName)} | msgId: ${info.messageId}`);
}


// --- Portal Magic Link Email ---

interface PortalMagicLinkData {
  to: string;
  fullName: string;
  token: string;
  cohortName: string;
  /**
   * Optional same-origin portal path to land on after verifying, instead of the
   * default dashboard — e.g. "/portal/class-checkin/<id>" so a student who
   * scanned the class QR while signed out completes their check-in. Callers MUST
   * pass a value already through safeNextPath(); this is not re-validated here.
   */
  next?: string;
  /** EP5.1: set when the person is in an Enterprise Client company and not a student: their AI project's sign-in mail. */
  enterpriseOrgName?: string | null;
  /** SC8.3: the link's real lifetime when it is not the usual 24 h (the card signup's 15 minutes), so the email says so. */
  linkLifetimeMs?: number;
}

export async function sendPortalMagicLink(data: PortalMagicLinkData): Promise<void> {
  if (!transporter) {
    // NOTE: this returns success to the caller, so a misconfigured SMTP env
    // shows the student "Check your email" for a mail that was never sent.
    // Logged loudly here; fixing the silent-success contract is tracked
    // separately (see the QR check-in audit, 2026-07-27).
    console.warn('[Email] SMTP not configured. Skipping magic link email to:', redactForLogs(data.to));
    return;
  }

  const portalBaseUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  // `next` is already sanitized to a same-origin /portal/ path by safeNextPath()
  // in participantService — encoded here so it survives as a single query value.
  const nextParam = data.next ? `&next=${encodeURIComponent(data.next)}` : '';
  const magicLink = `${portalBaseUrl}/portal/verify?token=${data.token}${nextParam}`;

  // NEVER REDIRECTED: this email contains a working login for `data.to`.
  // Test mode sent 35 of these to a single mailbox over 29 hours in October
  // 2026, locking 10 people out of the portal while handing their logins to
  // someone else. See resolveEmailRecipient's note on `neverRedirect`.
  const enterprise = data.enterpriseOrgName
    ? { fullName: data.fullName, orgName: data.enterpriseOrgName, ...(data.linkLifetimeMs ? { lifetimeMs: data.linkLifetimeMs } : {}) }
    : null;
  const r = await resolveEmailRecipient(
    data.to,
    enterprise ? enterpriseSignInSubject(enterprise) : `[Accelerator] Your Portal Access Link`,
    { neverRedirect: true }
  );
  const html = enterprise ? buildEnterpriseSignInHtml(enterprise, magicLink) : buildPortalMagicLinkHtml(data, magicLink);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-portal-magic-link'),
  }, 'login');

  console.log(`[Email] Portal magic link sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

// --- Enterprise client sign-in link (W32) ---

export interface EnterpriseClientLinkData {
  to: string;
  fullName: string;
  company: string;
  link: string;
}

const escapeHtmlText = (s: string): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The body of the client sign-in email. Exported so its wording can be tested. */
export function buildEnterpriseClientLinkHtml(data: EnterpriseClientLinkData): string {
  const first = escapeHtmlText(String(data.fullName || '').split(/\s+/)[0] || 'there');
  const link = escapeHtmlText(data.link);
  return [
    '<div style="font-family: arial, sans-serif; font-size: 15px; color: #1a202c; line-height: 1.6; max-width: 560px">',
    `<p>Hi ${first},</p>`,
    `<p>Here is your link to see where your Colaberry pilot for ${escapeHtmlText(data.company)} stands.</p>`,
    `<p><a href="${link}" style="display:inline-block;background:#2E6A86;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">See my pilot</a></p>`,
    '<p style="color:#4a5568;font-size:13px">The link works for 7 days. If you did not ask for it, you can ignore this email.</p>',
    '<p>Colaberry</p>',
    '</div>',
  ].join('\n');
}

export async function sendEnterpriseClientLink(data: EnterpriseClientLinkData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping enterprise client link to:', redactForLogs(data.to));
    return;
  }
  // NEVER REDIRECTED, for the same reason as the portal link: it is a working sign-in.
  const r = await resolveEmailRecipient(data.to, 'Your Colaberry pilot', { neverRedirect: true });
  const html = buildEnterpriseClientLinkHtml(data);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('enterprise-client-link'),
  }, 'login');
  console.log(`[Email] Enterprise client link sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

// --- Organization Invite Email (free member account, magic-link style) ---

interface OrgInviteData {
  to: string;
  fullName: string;
  orgName: string;
  token: string;
  /** EP5.1: the company is an Enterprise Client, so the invite is to their AI project, not the training. */
  enterprise?: boolean;
  inviterName?: string | null;
}

export async function sendOrgInviteEmail(data: OrgInviteData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping org invite to:', redactForLogs(data.to));
    return;
  }

  const portalBaseUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  const magicLink = data.enterprise
    ? `${portalBaseUrl}/portal/verify?token=${data.token}&next=${encodeURIComponent('/portal/client')}`
    : `${portalBaseUrl}/portal/verify?token=${data.token}`;

  // NEVER REDIRECTED: carries a /portal/verify token, so it is a login.
  const r = await resolveEmailRecipient(
    data.to,
    data.enterprise ? enterpriseInviteSubject(data) : `You're invited to join ${data.orgName} on Colaberry`,
    { neverRedirect: true },
  );
  const html = data.enterprise ? buildEnterpriseInviteHtml(data, magicLink) : buildOrgInviteHtml(data, magicLink);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-org-invite'),
  }, 'login');

  console.log(`[Email] Org invite sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

function buildOrgInviteHtml(data: OrgInviteData, magicLink: string): string {
  const firstName = (data.fullName || '').trim().split(/\s+/)[0] || 'there';
  const name = escapeHtml(firstName);
  const org = escapeHtml(data.orgName);
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
    .notice { font-size: 13px; color: #718096; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>You're invited to ${org}</h1>

  <p>Hi ${name},</p>

  <p>Your team lead set up <strong>${org}</strong> on the Colaberry Enterprise AI platform and invited you to join. A member account is ready for you, $0 to start. Click below to activate it and start building.</p>

  <p><a href="${magicLink}" class="cta">Activate My Account</a></p>

  <div class="highlight">
    <strong>Your account includes:</strong><br>
    &bull; Your personal Builder learning track<br>
    &bull; Hands-on labs and AI mentor<br>
    &bull; Skill progress your team lead can support you on
  </div>

  <p class="notice">This activation link expires in 30 days. If you weren't expecting this invitation, you can safely ignore this email.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

// --- Business-account welcome ---

interface OrgWelcomeData {
  to: string;
  fullName: string;
  orgName: string;
  /** True when the person typed a company name; false when we fell back to their own name. */
  hasRealCompanyName: boolean;
  /**
   * W38: the person is not signed in (the account was made for them at the demo-pilot form), so
   * the button is a sign-in link to their company page instead of the plain page.
   */
  signInToken?: string;
}

/**
 * Welcome the person who just created a business account.
 *
 * Registration previously sent NOTHING — someone created a company account on
 * the public site and heard back only silence. This is the counterpart to
 * `sendOrgInviteEmail`, which their teammates already receive.
 *
 * It is NOT idempotent by itself, deliberately: this function sends whenever it
 * is called, and `registerManager` owns the "only on first creation" decision
 * via the `created` flag from `findOrCreate`. Putting the guard at the call site
 * keeps the rule next to the state that decides it, rather than making this
 * function query the database to find out whether it should run.
 *
 * No magic-link token here, unlike the invite: the person is already signed in
 * (registration mints their JWT and redirects them into the workspace), so a
 * second activation link would be confusing. The CTA is a plain portal link.
 */
export async function sendOrgWelcomeEmail(data: OrgWelcomeData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping org welcome to:', redactForLogs(data.to));
    return;
  }

  const portalBaseUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  const companyLink = data.signInToken
    // W45: the account was made at /demo-pilot, so it lands on the client's build dashboard.
    ? `${portalBaseUrl}/portal/verify?token=${data.signInToken}&next=${encodeURIComponent('/portal/client')}`
    : `${portalBaseUrl}/portal/company`;

  // NEVER REDIRECTED when it carries a sign-in link: test mode must not hand one person's login
  // to another mailbox (the magic-link rule above). Without a link it redirects as before.
  // EP5.1: a sign-in token means the account was made at /demo-pilot (the only caller that asks for
  // one), so this is an Enterprise Client: welcome them to their AI project, not the training account.
  const enterprise = Boolean(data.signInToken);
  const r = await resolveEmailRecipient(
    data.to,
    enterprise
      ? enterpriseWelcomeSubject(data)
      : data.hasRealCompanyName
        ? `${data.orgName} is set up on Colaberry`
        : 'Your Colaberry business account is ready',
    data.signInToken ? { neverRedirect: true } : undefined,
  );
  const html = enterprise ? buildEnterpriseWelcomeHtml(data, companyLink) : buildOrgWelcomeHtml(data, companyLink);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-org-welcome'),
    // Release 5: a sign-in link makes this a login (same rule as `neverRedirect` above).
  }, data.signInToken ? 'login' : 'automated');

  console.log(`[Email] Org welcome sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

function buildOrgWelcomeHtml(data: OrgWelcomeData, companyLink: string): string {
  const firstName = (data.fullName || '').trim().split(/\s+/)[0] || 'there';
  const name = escapeHtml(firstName);
  const org = escapeHtml(data.orgName);

  // When no company name was supplied the org is named after the person, so
  // "Welcome to Dana Reyes" would read as nonsense. Address the account instead.
  const heading = data.hasRealCompanyName
    ? `${org} is set up`
    : 'Your business account is ready';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
    .notice { font-size: 13px; color: #718096; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(heading)}</h1>

  <p>Hi ${name},</p>

  <p>Your business account on the Colaberry Enterprise AI platform is ready. You can invite your team, see what each person is building, and track readiness across the company from one place.</p>

  <p><a href="${companyLink}" class="cta">Open Your Company Workspace</a></p>

  <div class="highlight">
    <strong>What you can do now:</strong><br>
    &bull; Invite teammates. Each gets their own builder account, $0 to start<br>
    &bull; Watch skills, evidence and readiness roll up across your team<br>
    &bull; Keep your own builder track alongside the manager view
  </div>

  <p class="notice">You are signed in already, so this link opens your workspace directly. If you did not create this account, reply to this email and we will remove it.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

// --- Admissions Document Delivery ---

interface AdmissionsDocumentParams {
  to: string;
  name: string;
  documentType: string;
  documentUrl?: string;
  documentContent?: string;
}

/**
 * What actually happened, so the caller cannot report a send that did not occur.
 *
 * This used to return `void` and return early on two different failures, which is how
 * Maya came to tell visitors a document had been emailed when no mail had left. The
 * caller now has to look at the outcome to make a claim about it.
 */
export type AdmissionsDocumentOutcome =
  | { outcome: 'sent'; messageId: string }
  | { outcome: 'refused'; reason: 'no_document_to_send' | 'smtp_not_configured' | 'kill_switch' };

export interface RenderedAdmissionsDocument {
  subject: string;
  html: string;
}

/**
 * Render the admissions-document email WITHOUT sending it.
 *
 * -- WHY THIS WAS SPLIT OUT (2026-11-13) --
 *
 * `sendAdmissionsDocument` below assembled this HTML inline and then handed it straight to the
 * transport. That was fine while the only way to compose the message was to send it. It stopped
 * being fine when the message had to be REVIEWED first: Maya's outbound approval queue stores
 * the exact bytes a person approves, and a queue row built from anything other than the real
 * rendered message would have let "approved" mean "approved a summary of something that was
 * then produced, unreviewed, at delivery".
 *
 * So the rendering is here, the sending is below, and both use this one function. There is no
 * second template and no way for the reviewed bytes and the transmitted bytes to be produced by
 * different code.
 *
 * Returns `null` for the same case the sender refuses: no URL and no inline content means there
 * is no document, and a letter describing an enclosure that does not exist is worse than no
 * letter. The refusal stays in the sender too; this just cannot render one either.
 */
export function renderAdmissionsDocument(
  params: AdmissionsDocumentParams,
): RenderedAdmissionsDocument | null {
  if (!params.documentUrl && !params.documentContent) return null;

  const documentTitles: Record<string, string> = {
    executive_briefing: 'Executive Briefing',
    program_overview: 'Program Overview',
    enterprise_guide: 'Enterprise Training Guide',
    pricing_guide: 'Pricing Guide',
  };
  const title = documentTitles[params.documentType] || params.documentType;
  const contentSection = params.documentUrl
    ? `<p><a href="${params.documentUrl}" class="cta">Download ${title}</a></p>`
    : `<div class="highlight">${params.documentContent}</div>`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <h1>${title}</h1>

  <p>Dear ${params.name},</p>

  <p>Thank you for your interest in the Colaberry Enterprise AI Leadership Accelerator. As requested, here is your ${title}.</p>

  ${contentSection}

  <p>If you have any questions after reviewing this material, I'm here to help. You can reply to this email or chat with me on the website.</p>

  <p>Warm regards,<br><strong>Maya</strong><br>Director of Admissions, Colaberry Enterprise AI Division</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();

  return { subject: `Your ${title} - Colaberry AI Leadership Accelerator`, html };
}

export async function sendAdmissionsDocument(
  params: AdmissionsDocumentParams,
): Promise<AdmissionsDocumentOutcome> {
  // REFUSE rather than send a letter that describes an enclosure we do not have.
  //
  // With neither a URL nor inline content there is nothing to deliver, and the body below
  // used to fall through to a sentence telling the reader the document was enclosed. This
  // function adds no attachment, ever, so that sentence was false every time it rendered.
  // A false statement in outbound mail signed as Maya is worse than no mail, so this is a
  // refusal and not a quieter fallback sentence. The suite asserts the phrase is absent
  // from this whole file, so do not reintroduce it even in a comment.
  if (!params.documentUrl && !params.documentContent) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'email',
      event: 'admissions_document_refused', outcome: 'failure',
      error_class: 'NoDocumentToSend',
      context: { document_type: params.documentType, to: redactForLogs(params.to) },
    }));
    return { outcome: 'refused', reason: 'no_document_to_send' };
  }

  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping admissions document to:', redactForLogs(params.to));
    return { outcome: 'refused', reason: 'smtp_not_configured' };
  }

  // ONE TEMPLATE, TWO PATHS. `renderAdmissionsDocument` is the same function Maya's outbound
  // approval queue calls at compose time, so the bytes reviewed there and the bytes sent here
  // cannot be produced by different code. The null case is already refused above.
  const rendered = renderAdmissionsDocument(params);
  if (!rendered) return { outcome: 'refused', reason: 'no_document_to_send' };
  const { subject, html } = rendered;
  const r = await resolveEmailRecipient(params.to, subject);

  const info = await guardedSendMail({
    from: `"Maya - Colaberry Admissions" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('admissions-document'),
  }, 'automated');
  // Release 5 fix B9 (no live caller today): a held send is refused, never `sent` with an empty id.
  if (blockedSendResult(info)?.errorClass === 'AutomatedSendBlocked') return { outcome: 'refused', reason: 'kill_switch' };

  console.log(`[Email] Admissions document (${params.documentType}) sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
  return { outcome: 'sent', messageId: info.messageId };
}

// ─── Alert Email ──────────────────────────────────────────────────────────

export async function sendAlertEmail(to: string, alert: { type: string; severity: number; title: string; description?: string; impact_area?: string; source_type?: string; urgency?: string; created_at?: Date }): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping alert email to:', redactForLogs(to));
    return;
  }

  const severityColors: Record<number, string> = { 1: '#38a169', 2: '#2b6cb0', 3: '#d69e2e', 4: '#dd6b20', 5: '#e53e3e' };
  const typeLabels: Record<string, string> = { info: 'Information', insight: 'Insight', opportunity: 'Opportunity', warning: 'Warning', critical: 'Critical Alert' };

  const color = severityColors[alert.severity] || '#718096';
  const label = typeLabels[alert.type] || alert.type;
  const subject = `[${label}] ${alert.title}`;

  const r = await resolveEmailRecipient(to, subject);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 22px; }
    .alert-bar { background: ${color}; color: #fff; padding: 12px 20px; border-radius: 6px; font-weight: 600; font-size: 16px; margin-bottom: 16px; }
    .detail { background: #f7fafc; border-left: 4px solid ${color}; padding: 14px 18px; margin: 12px 0; border-radius: 0 6px 6px 0; }
    .meta { font-size: 13px; color: #718096; margin-top: 8px; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <div class="alert-bar">${label} - Severity ${alert.severity}/5</div>
  <h1>${alert.title}</h1>
  ${alert.description ? `<div class="detail">${alert.description}</div>` : ''}
  <div class="meta">
    ${alert.impact_area ? `<strong>Impact Area:</strong> ${alert.impact_area}<br>` : ''}
    ${alert.urgency ? `<strong>Urgency:</strong> ${alert.urgency}<br>` : ''}
    <strong>Source:</strong> ${alert.source_type || 'system'}
  </div>
  <p style="margin-top: 20px;">Review this alert in the <a href="https://enterprise.colaberry.ai/admin/intelligence" style="color: #2b6cb0; font-weight: 600;">Intelligence OS</a>.</p>
  <div class="footer">
    <p>Colaberry AI Organization - Alert Intelligence Engine</p>
  </div>
</body>
</html>
  `.trim();

  const info = await guardedSendMail({
    from: `"Cory - AI Operations" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('alert-notification'),
  }, 'staff');

  console.log(`[Email] Alert email sent to: ${redactForLogs(r.to)} | type: ${alert.type} | msgId: ${info.messageId}`);
}

// ─── AI Workforce Ticket Approval Email ────────────────────────────────────
// Fires ONLY when an AI Workforce director's action needs a human decision
// before it can proceed (today: the Marketing director's content-idea
// proposal) — never for the 9 directors that work independently. Deep-links
// straight to the ticket so the recipient can act without hunting for it.

export async function sendTicketApprovalEmail(data: {
  ticketId: string;
  replyToken: string;
  title: string;
  description?: string;
  directorName: string;
}): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping ticket approval email for ticket:', data.ticketId);
    return;
  }

  const to = await getAdminRecipients();
  // Title/description originate from LLM output (the Marketing director's content
  // idea) constrained only by a prompt instruction, not guaranteed plain text —
  // escape before interpolating, same as this file's other user/model-sourced fields.
  const safeTitle = escapeHtml(data.title);
  const safeDescription = data.description ? escapeHtml(data.description).replace(/\n/g, '<br>') : '';
  const subject = `[Approval needed] ${safeTitle}`;
  const r = await resolveEmailRecipient(to, subject);
  const ticketUrl = `${env.frontendUrl}/admin/tickets?open=${encodeURIComponent(data.ticketId)}`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 22px; }
    .alert-bar { background: #d69e2e; color: #fff; padding: 12px 20px; border-radius: 6px; font-weight: 600; font-size: 16px; margin-bottom: 16px; }
    .detail { background: #f7fafc; border-left: 4px solid #d69e2e; padding: 14px 18px; margin: 12px 0; border-radius: 0 6px 6px 0; }
    .meta { font-size: 13px; color: #718096; margin-top: 8px; }
    .cta { display: inline-block; margin-top: 20px; padding: 10px 20px; background: #2b6cb0; color: #fff !important; border-radius: 6px; font-weight: 600; text-decoration: none; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
  </style>
</head>
<body>
  <div class="alert-bar">AI Workforce: approval needed</div>
  <h1>${safeTitle}</h1>
  ${safeDescription ? `<div class="detail">${safeDescription}</div>` : ''}
  <div class="meta"><strong>Raised by:</strong> ${escapeHtml(data.directorName)}</div>
  <p><a href="${ticketUrl}" class="cta">Review the ticket</a></p>
  <p style="font-size: 13px; color: #718096;">Nothing has been published or sent. Everything else here runs on its own. You're only hearing about this one because it needs a decision first.</p>
  <div class="footer">
    <p>Colaberry AI Workforce</p>
  </div>
</body>
</html>
  `.trim();

  // Built by `ticketReplyAddress`, not formatted here. `ticketReplyService.ts` parses this
  // shape on the way back in, so a retyped format string here is an email that reaches
  // Mandrill and routes nowhere, with nothing failing where a test would see it. The comment
  // above moved into that module with the format, so the reasoning travels with the code.
  const replyToHeader = ticketReplyToHeader(data);

  const info = await guardedSendMail({
    from: `"Colaberry AI Workforce" <${env.emailFrom}>`,
    // Omitted entirely when the id or the token is missing, rather than sent with a blank
    // segment: an address like `ticket-abc-@...` looks like a working reply path, accepts a
    // reply and drops it, and the person who replied has no way to know.
    ...(replyToHeader ? { replyTo: replyToHeader } : {}),
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('ai-workforce-ticket-approval'),
  }, 'staff');

  console.log(`[Email] Ticket approval email sent to: ${redactForLogs(r.to)} | ticket: ${data.ticketId} | msgId: ${info.messageId}`);
}

/** Brief plain-text confirmation that an email-reply approve/reject registered — closes
 *  the loop so a reply never silently no-ops without the sender knowing. */
export async function sendTicketReplyConfirmation(data: {
  to: string;
  ticketNumber: number;
  title: string;
  outcome: 'done' | 'cancelled' | 'commented';
}): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping ticket reply confirmation.');
    return;
  }
  const outcomeText = data.outcome === 'done' ? 'approved and marked done' : data.outcome === 'cancelled' ? 'rejected and cancelled' : 'recorded as a comment (no status change)';
  const text = `Got it. Ticket #${data.ticketNumber} ("${data.title}") ${outcomeText}.\n\n- Colaberry AI Workforce`;
  const r = await resolveEmailRecipient(data.to, `Re: [Approval needed] ${data.title}`);
  const info = await guardedSendMail({
    from: `"Colaberry AI Workforce" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    text,
    headers: emailHeaders('ai-workforce-ticket-reply-confirmation'),
  }, 'staff');
  console.log(`[Email] Ticket reply confirmation sent to: ${redactForLogs(r.to)} | ticket #${data.ticketNumber} | msgId: ${info.messageId}`);
}

// ─── Generic Send (EmailSendFn adapter) ────────────────────────────────────
// Matches intelligence/systemStateEngine/incidents/subscribers/emailSubscriber.ts's
// injected send_fn shape — lets any {to, subject, html, text} caller ride the
// same guarded/kill-switch-aware transport as every purpose-built sender above,
// without needing to know about Mandrill/nodemailer directly.

export async function sendRawEmail(input: {
  to: string[];
  subject: string;
  html: string;
  text: string;
  /**
   * Sender identity. Optional and defaulted to the historical
   * "Cory - AI Operations" so every existing caller is unchanged. Supplied by
   * campaigns that are NOT from Cory — a personal note from Ali arriving under
   * an ops-agent byline is a content defect, not a cosmetic one.
   */
  fromName?: string;
  fromEmail?: string;
  replyTo?: string;
  /** Mandrill X-MC-Tags value, for per-campaign reporting. */
  tag?: string;
  /** Why this is sent (release 5). Required: the caller decides, tsc enforces. */
  purpose: EmailPurpose;
}): Promise<{ ok: boolean; error?: string; messageId?: string; errorClass?: 'AutomatedSendBlocked' }> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping send to:', input.to.join(', '));
    return { ok: false, error: 'SMTP not configured' };
  }
  if (input.to.length === 0) {
    return { ok: false, error: 'No recipients' };
  }

  try {
    const info = await guardedSendMail({
      from: `"${input.fromName ?? 'Cory - AI Operations'}" <${input.fromEmail ?? env.emailFrom}>`,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      to: input.to.join(', '),
      subject: input.subject,
      html: input.html,
      text: input.text,
      headers: emailHeaders(input.tag ?? 'incident-notification'),
    }, input.purpose);
    // guardedSendMail resolves (doesn't throw) when the kill switch blocks the
    // send — callers of this adapter (e.g. the incident subscriber) treat
    // ok:true as "actually delivered," so a blocked send must report false,
    // not silently look like success.
    // PREFIX, not an exact string (release 5): the guard now has more than one block
    // response (`blocked_by_kill_switch_unreadable`), and an exact match let any new one
    // fall through to ok:true. Every `blocked_by_*` stub is a non-delivery.
    const response = typeof info?.response === 'string' ? info.response : '';
    if (response.startsWith('blocked_by_')) {
      return {
        ok: false,
        error: response.replace(/^blocked_by_/, 'blocked by ').replace(/_/g, ' '),
        // A kill-switch hold is not a failure (plan X1): callers check this class first.
        ...(response.startsWith('blocked_by_kill_switch') ? { errorClass: 'AutomatedSendBlocked' as const } : {}),
      };
    }
    console.log(`[Email] Raw send to: ${input.to.join(', ')} | msgId: ${info.messageId}`);
    // The provider's message id is RETURNED, not merely logged. An idempotent
    // send ledger has to record which provider message a claim produced, and a
    // value that exists only inside a log line cannot be written to a row.
    return { ok: true, messageId: info.messageId };
  } catch (err: any) {
    console.error(`[Email] Raw send failed to ${input.to.join(', ')}: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// ─── Executive Briefing Email ─────────────────────────────────────────────

import type { ExecutiveBriefingData } from './executiveBriefingService';

export async function sendBriefingEmail(to: string, data: ExecutiveBriefingData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping briefing email to:', redactForLogs(to));
    return;
  }

  const isWeekly = data.type === 'weekly';
  const dateStr = data.generatedAt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const subject = isWeekly
    ? `Ali, here's your week in review`
    : `Ali, here's what happened today`;

  const r = await resolveEmailRecipient(to, subject);

  const fleet = data.agentFleet;
  const alerts = data.alertSummary;
  const tickets = data.ticketSummary;
  const cm = data.campaignMetrics;

  // Campaign performance assessment
  const campaignSection = cm ? (() => {
    const campaignBreakdown = cm.byCampaign.map(c => `${c.type.replace(/_/g, ' ')}: ${c.sent}`).join(', ');
    const topClickersHtml = cm.topClickers.length > 0
      ? cm.topClickers.map(c => `<li><strong>${c.name}</strong>${c.company ? ` (${c.company})` : ''}${c.title ? ` - ${c.title}` : ''} - ${c.clicks} clicks</li>`).join('')
      : '<li>No clicks recorded yet</li>';
    const advisorHtml = cm.advisorVisitors.length > 0
      ? cm.advisorVisitors.map(v => `<li><strong>${v.name}</strong>${v.company ? ` (${v.company})` : ''} - ${v.pageviews} pageviews</li>`).join('')
      : '<li>No advisor visitors</li>';
    return `
    <div class="highlight">
      <strong>Outreach:</strong> ${cm.emailsSent.toLocaleString()} emails, ${cm.smsSent} SMS, ${cm.callsMade} calls<br>
      <strong>Engagement:</strong> ${cm.uniqueOpens} opens (${cm.openRate}), ${cm.uniqueClicks} clicks (${cm.clickRate}), ${cm.replies} replies<br>
      <strong>Advisor:</strong> ${cm.advisorClicks} clicked to AI Workforce Designer<br>
      <strong>Demos:</strong> ${cm.demoStarts} started, ${cm.demoCompletes} completed<br>
      <strong>Bookings:</strong> ${cm.bookings} | <strong>Unsubscribes:</strong> ${cm.unsubscribes}
    </div>
    <p style="font-size:13px;color:#718096;">By campaign: ${campaignBreakdown}</p>
    <p><strong>Top clickers:</strong></p>
    <ul style="font-size:13px;">${topClickersHtml}</ul>
    <p><strong>AI Workforce Designer visitors:</strong></p>
    <ul style="font-size:13px;">${advisorHtml}</ul>`;
  })() : '';

  // System health (secondary)
  const fleetAssessment = fleet.errored > 0
    ? `${fleet.errored} agent${fleet.errored > 1 ? 's' : ''} errored out of ${fleet.total}.`
    : `All ${fleet.total} agents healthy.`;
  const alertAssessment = alerts.criticalOpen > 0
    ? `${alerts.criticalOpen} critical alert${alerts.criticalOpen > 1 ? 's' : ''}.`
    : alerts.openCount > 0 ? `${alerts.openCount} alerts, none critical.` : 'No alerts.';

  const overallTone = cm && cm.bookings > 0
    ? `We got ${cm.bookings} new booking${cm.bookings > 1 ? 's' : ''}. Here's the full picture:`
    : cm && cm.uniqueClicks > 20
    ? `Good engagement today -- ${cm.uniqueClicks} people clicked through. Here's the breakdown:`
    : cm && cm.emailsSent > 0
    ? `${cm.emailsSent.toLocaleString()} emails went out. Here's how they performed:`
    : 'Here\'s where things stand:';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.7; max-width: 600px; margin: 0 auto; padding: 20px; }
    .date { color: #718096; font-size: 13px; margin-bottom: 16px; }
    p { margin: 8px 0; }
    ul { padding-left: 20px; }
    li { margin-bottom: 6px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 12px 16px; margin: 16px 0; border-radius: 0 6px 6px 0; font-size: 14px; }
    .sys { background: #f7fafc; border-left: 4px solid #a0aec0; padding: 10px 14px; margin: 12px 0; border-radius: 0 6px 6px 0; font-size: 12px; color: #718096; }
    a { color: #2b6cb0; }
    .sig { margin-top: 28px; color: #718096; font-size: 13px; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="date">${dateStr}</div>

  <p>Hey Ali,</p>

  <p>${overallTone}</p>

  ${campaignSection}
  ${data.marketplaceLine ? `<div class="highlight"><strong>Marketplace:</strong> ${escapeHtml(data.marketplaceLine)}</div>` : ''}

  <div class="sys">
    <strong>System:</strong> ${fleetAssessment} ${alertAssessment} ${tickets.criticalOpen > 0 ? tickets.criticalOpen + ' critical tickets.' : ''}
  </div>

  <p style="font-size:13px;">Full details in the <a href="https://enterprise.colaberry.ai/admin/war-room">War Room</a>.</p>

  <div class="sig">
    Cory<br>
    AI Chief of Staff, Colaberry
  </div>
</body>
</html>
  `.trim();

  const info = await guardedSendMail({
    from: `"Cory - AI COO" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('executive-briefing'),
  }, 'staff');

  console.log(`[Email] ${isWeekly ? 'Weekly' : 'Daily'} briefing sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

// Aleem's accepted redesign of this email lives in ./email/portalAccessEmail.ts
// (UX Team to-do 10478732232, comment 10478789584, 2026-11-05). That module
// also records the two claims from his mockup that are not true of this
// system's tokens and so are not shipped.
function buildPortalMagicLinkHtml(data: PortalMagicLinkData, magicLink: string): string {
  return buildPortalAccessEmailHtml(
    { fullName: data.fullName, cohortName: data.cohortName },
    magicLink
  );
}

// ─── Curriculum Impact Digest ─────────────────────────────────────────────

interface CurriculumImpactItem {
  url: string;
  content_type: string;
  score: number;
  severity: string;
  rationale: string;
}

export async function sendCurriculumImpactDigest(
  to: string,
  items: CurriculumImpactItem[],
): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping curriculum impact digest to:', redactForLogs(to));
    return;
  }

  const severityColor: Record<string, string> = {
    critical: '#e53e3e',
    high: '#dd6b20',
    medium: '#d69e2e',
    low: '#38a169',
  };

  const rows = items
    .map(
      e => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#2d3748;word-break:break-all;">${e.url}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#4a5568;">${e.content_type}</td>
      <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">
        <span style="background:${severityColor[e.severity] || '#718096'};color:#fff;border-radius:4px;padding:2px 8px;font-size:12px;font-weight:600;">${e.score}/10</span>
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#718096;">${e.rationale}</td>
    </tr>`,
    )
    .join('');

  const subject = `[Anthropic Intelligence] ${items.length} high-impact content change${items.length > 1 ? 's' : ''} detected`;
  const r = await resolveEmailRecipient(to, subject);

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:'Segoe UI',system-ui,sans-serif;color:#2d3748;max-width:680px;margin:0 auto;padding:24px;">
  <div style="background:#0f1729;padding:20px 24px;border-radius:8px 8px 0 0;">
    <p style="margin:0;color:#94a3b8;font-size:12px;letter-spacing:.08em;text-transform:uppercase;">Anthropic Intelligence Layer &middot; L3</p>
    <h1 style="margin:6px 0 0;color:#fff;font-size:20px;font-weight:700;">Curriculum Impact Alert</h1>
  </div>
  <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;padding:24px;">
    <p style="margin:0 0 20px;font-size:14px;">
      <strong>${items.length}</strong> Anthropic content change${items.length > 1 ? 's' : ''} scored <strong>7 or above</strong>. Review for curriculum updates.
    </p>
    <table style="width:100%;border-collapse:collapse;">
      <thead>
        <tr style="background:#f7fafc;">
          <th style="padding:10px 12px;text-align:left;font-size:12px;color:#718096;text-transform:uppercase;letter-spacing:.05em;border-bottom:2px solid #e2e8f0;">URL</th>
          <th style="padding:10px 12px;text-align:left;font-size:12px;color:#718096;text-transform:uppercase;letter-spacing:.05em;border-bottom:2px solid #e2e8f0;">Type</th>
          <th style="padding:10px 12px;text-align:center;font-size:12px;color:#718096;text-transform:uppercase;letter-spacing:.05em;border-bottom:2px solid #e2e8f0;">Score</th>
          <th style="padding:10px 12px;text-align:left;font-size:12px;color:#718096;text-transform:uppercase;letter-spacing:.05em;border-bottom:2px solid #e2e8f0;">Rationale</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="margin:20px 0 0;font-size:13px;color:#718096;">
      Review full change log at
      <a href="https://enterprise.colaberry.ai/admin/anthropic/change-events" style="color:#2b6cb0;">enterprise.colaberry.ai/admin/anthropic/change-events</a>
    </p>
  </div>
  <div style="margin-top:20px;font-size:12px;color:#a0aec0;text-align:center;">
    Colaberry Enterprise AI &middot; Anthropic Intelligence Layer &middot; automated nightly at 03:00 UTC
  </div>
</body>
</html>
  `.trim();

  const info = await guardedSendMail({
    from: `"Cory - AI Operations" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('curriculum-impact-alert'),
  }, 'staff');

  console.log(
    `[Email] Curriculum impact digest sent to: ${redactForLogs(r.to)} | items: ${items.length} | msgId: ${info.messageId}`,
  );
}

// --- AI Mock Interview Result ---

export interface InterviewResultEmailData {
  to: string;
  full_name: string;
  week_number: number;
  total_score: number;
  feedback: string;
}

export async function sendInterviewResult(data: InterviewResultEmailData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping interview result email to:', redactForLogs(data.to));
    return;
  }

  const r = await resolveEmailRecipient(
    data.to,
    `[Accelerator] Week ${data.week_number} Mock Interview Results`
  );

  const scoreColor = data.total_score >= 70 ? '#10b981' : data.total_score >= 50 ? '#f59e0b' : '#ef4444';
  const html = `
<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
  <h2 style="color:#1e293b">Week ${data.week_number} Mock Interview Complete</h2>
  <p>Hi ${data.full_name},</p>
  <p>Your Week ${data.week_number} AI mock interview has been scored.</p>
  <div style="background:#f8fafc;border-radius:8px;padding:20px;margin:20px 0;text-align:center">
    <div style="font-size:48px;font-weight:700;color:${scoreColor}">${data.total_score}</div>
    <div style="color:#64748b;font-size:14px">out of 100</div>
  </div>
  <h3 style="color:#1e293b">Feedback</h3>
  <p style="color:#374151;line-height:1.6">${data.feedback}</p>
  <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0">
  <p style="color:#64748b;font-size:13px">Colaberry Enterprise AI · Forward Deployed AI Engineer Accelerator</p>
</body></html>`;

  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-interview-result'),
  }, 'automated');

  console.log(`[Email] Interview result sent to: ${redactForLogs(r.to)} | week: ${data.week_number} | score: ${data.total_score} | msgId: ${info.messageId}`);
}

// The digest's data contract and its HTML live in ./email/communityDigestEmail
// .ts, which carries Aleem's accepted redesign (UX Team to-do 10478732232,
// 2026-11-05). Re-exported here so existing importers are unaffected.
export type { CommunityDigestEmailData, DigestMention, DigestEvent };
/** @deprecated Use DigestEvent from ./email/communityDigestEmail. */
export type CommunityDigestEmailEvent = DigestEvent;

// Daily community digest (REQ-C6) — one deduped send per (member, date),
// enforced upstream by CommunityDigestLog's unique constraint in
// communityDigestService.ts, not by anything in this function.
export async function sendCommunityDigestEmail(data: CommunityDigestEmailData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping community digest to:', redactForLogs(data.to));
    return;
  }

  const r = await resolveEmailRecipient(data.to, '[Accelerator] Your Community Digest');

  const html = buildCommunityDigestHtml(data);

  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('community-digest'),
  }, 'automated');

  console.log(`[Email] Community digest sent to: ${redactForLogs(r.to)} | date: ${data.digestDate} | msgId: ${info.messageId}`);
}

// --- Sponsor (Door B employer) Portal Magic Link Email ---

interface SponsorMagicLinkData {
  to: string;
  contactName: string;
  companyName: string;
  token: string;
}

function buildSponsorMagicLinkHtml(data: SponsorMagicLinkData, magicLink: string): string {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Segoe UI', system-ui, sans-serif; color: #2d3748; line-height: 1.6; max-width: 600px; margin: 0 auto; padding: 20px; }
    h1 { color: #1a365d; font-size: 24px; }
    .highlight { background: #f7fafc; border-left: 4px solid #1a365d; padding: 16px 20px; margin: 16px 0; border-radius: 0 8px 8px 0; }
    .cta { display: inline-block; background: #1a365d; color: #ffffff; padding: 14px 28px; border-radius: 6px; text-decoration: none; font-weight: 600; margin: 16px 0; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 14px; color: #718096; }
    .notice { font-size: 13px; color: #718096; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>Access Your Sponsor Dashboard</h1>

  <p>Dear ${data.contactName},</p>

  <p>You requested access to the <strong>${data.companyName}</strong> sponsor dashboard. Click the button below to sign in:</p>

  <p><a href="${magicLink}" class="cta">Access My Dashboard</a></p>

  <div class="highlight">
    <strong>Your dashboard includes:</strong><br>
    &bull; Seat usage (purchased, redeemed, available)<br>
    &bull; Your sponsored team, ranked<br>
    &bull; Demo Day candidates
  </div>

  <p class="notice">This link expires in 30 days. If you did not request this link, you can safely ignore this email.</p>

  <div class="footer">
    <p>Colaberry Enterprise AI Division<br>
    AI Leadership | Architecture | Implementation | Advisory</p>
  </div>
</body>
</html>
  `.trim();
}

export async function sendSponsorMagicLink(data: SponsorMagicLinkData): Promise<void> {
  if (!transporter) {
    console.warn('[Email] SMTP not configured. Skipping sponsor magic link email to:', redactForLogs(data.to));
    return;
  }

  const portalBaseUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  const magicLink = `${portalBaseUrl}/sponsor/dashboard?token=${data.token}`;

  const r = await resolveEmailRecipient(
    data.to,
    `[Accelerator] Your Sponsor Dashboard Access Link`
  );
  const html = buildSponsorMagicLinkHtml(data, magicLink);
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('accelerator-sponsor-magic-link'),
  }, 'login');

  console.log(`[Email] Sponsor magic link sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`);
}

interface DeliveryClientMagicLinkData {
  to: string;
  displayName?: string | null;
  brandName?: string | null;
  token: string;
}

/**
 * The sign-in link for a client reviewer.
 *
 * Deliberately says almost nothing. It names no project, no engagement and no company,
 * because a mailbox is not a controlled surface: it is forwarded, quoted into threads,
 * synced to phones and read on screens in meetings. Everything specific waits until the
 * link is redeemed and the session is scoped.
 *
 * It also does not say who invited them or which brand's engagement it is unless the
 * brand is already known - the same reason the sign-in refusal is uniform.
 */
function buildDeliveryClientMagicLinkHtml(
  data: DeliveryClientMagicLinkData,
  magicLink: string,
): string {
  const who = data.displayName ? escapeHtml(data.displayName) : 'there';
  const brand = data.brandName ? escapeHtml(data.brandName) : 'Colaberry';
  return `
<div style="font-family:Segoe UI,system-ui,-apple-system,sans-serif;color:#2d3748;line-height:1.6;max-width:520px">
  <p>Hi ${who},</p>
  <p>Here is your sign-in link for your ${brand} project review.</p>
  <p style="margin:28px 0">
    <a href="${magicLink}"
       style="background:#FB2832;color:#fff;padding:12px 22px;border-radius:6px;
              text-decoration:none;font-weight:600;display:inline-block">
      Open your review
    </a>
  </p>
  <p style="font-size:13px;color:#718096">
    This link works once and expires in one hour. If it has expired, request a new one
    from the sign-in page.
  </p>
  <p style="font-size:13px;color:#718096">
    If you were not expecting this, you can ignore it - the link only works for the
    address it was sent to, and nothing happens until it is opened.
  </p>
</div>`;
}

/**
 * Send a client reviewer their sign-in link.
 *
 * The token reaches this function raw because it has to travel in the URL. It is never
 * logged: `redactForLogs` covers the address, and the link itself is deliberately absent
 * from the log line, since a magic link in a log file is a credential in a log file.
 */
export async function sendDeliveryClientMagicLink(
  data: DeliveryClientMagicLinkData,
): Promise<void> {
  if (!transporter) {
    console.warn(
      '[Email] SMTP not configured. Skipping client sign-in link to:',
      redactForLogs(data.to),
    );
    return;
  }

  const baseUrl = env.frontendUrl || 'https://enterprise.colaberry.ai';
  const magicLink = `${baseUrl}/client?token=${encodeURIComponent(data.token)}`;

  // NEVER REDIRECTED: carries a /client sign-in token, so it is a login.
  const r = await resolveEmailRecipient(data.to, 'Your project review sign-in link', {
    neverRedirect: true,
  });
  const html = buildDeliveryClientMagicLinkHtml(data, magicLink);
  const info = await guardedSendMail({
    from: `"Colaberry" <${env.emailFrom}>`,
    replyTo: `"Colaberry" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html,
    text: htmlToPlainText(html),
    headers: emailHeaders('delivery-client-magic-link'),
  }, 'login');

  // Address redacted, link omitted entirely.
  console.log(
    `[Email] Client sign-in link sent to: ${redactForLogs(r.to)} | msgId: ${info.messageId}`,
  );
}
