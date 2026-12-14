/**
 * enterpriseIntakeEmails - the two automatic emails of the v2 intake (2026-11-21).
 *
 *  1. The interview reminder: a client who chose "do my AI interview later" gets their link at
 *     the time they picked. Transactional, from "Colaberry Enterprise AI", like the W32 sign-in
 *     link (they asked for it by scheduling). NEVER redirected in test mode, for the same reason
 *     as the sign-in link: it carries their working intake link.
 *  2. Ali's meeting brief: one visual summary of the client, led by the meeting date, to
 *     ali@colaberry.com. Internal, so it follows the normal test-mode redirect.
 *
 * These live here, not in emailService.ts (2,000+ lines; CLAUDE.md: never grow a file past the
 * ceiling), and reuse its one transport chokepoint (guardedSendMail: kill switch, dev guard).
 *
 * Failure handling: each sender THROWS when the send did not happen (no SMTP, kill switch, dev
 * guard, transport error), so the caller's claim is released and its capped retry applies.
 */
import { env } from '../../config/env';
import { emailHeaders, guardedSendMail, htmlToPlainText, resolveEmailRecipient } from '../emailService';
import { redactForLogs } from '../../utils/piiRedaction';
import { AutomatedSendBlockedError, assertAutomatedSendAllowed } from '../automatedSendStop';
import { killSwitchBlockCause, type EmailPurpose } from '../email/emailPurpose';
import { ENTERPRISE_DEMO_READY_SUBJECT, buildEnterpriseDemoReadyHtml, buildEnterpriseInterviewReminderHtml } from '../email/enterpriseClientEmails';

export const ALI_INBOX = 'ali@colaberry.com';

export class EmailNotSent extends Error {
  error_class = 'UpstreamUnavailable';
  constructor(reason: string) {
    super(`email not sent: ${reason}`);
    this.name = 'EmailNotSent';
  }
}

async function send(tag: string, purpose: EmailPurpose, options: { to: string; subject: string; html: string; neverRedirect: boolean }): Promise<void> {
  if (!env.mandrillApiKey) throw new EmailNotSent('SMTP not configured');
  const r = await resolveEmailRecipient(options.to, options.subject, { neverRedirect: options.neverRedirect });
  const info = await guardedSendMail({
    from: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    replyTo: `"Colaberry Enterprise AI" <${env.emailFrom}>`,
    to: r.to,
    subject: r.subject,
    html: options.html,
    text: htmlToPlainText(options.html),
    headers: emailHeaders(tag),
  }, purpose);
  // Release 5: a kill-switch block at the transport (the switch turned on after stop B) is the
  // same hold as stop B, so it throws the same class and the caller restores claim and attempt.
  const blockCause = killSwitchBlockCause(info);
  if (blockCause) throw new AutomatedSendBlockedError(tag, blockCause);
  const response = String((info as { response?: string })?.response || '');
  if (response.startsWith('blocked_')) throw new EmailNotSent(response);
  console.log(JSON.stringify({ level: 'info', service: 'enterprise-intake-email', event: `${tag}_sent`, outcome: 'success',
    context: { to: redactForLogs(r.to), message_id: (info as { messageId?: string })?.messageId || null } }));
}

// --- 1. The interview reminder ---

export interface ReminderData {
  to: string;
  fullName: string;
  company: string;
  link: string;
  /** "Monday, November 23 at 9:00 AM Central", when their meeting with Ali is booked. */
  meetingWhen: string | null;
}

export const REMINDER_SUBJECT = 'Your 10-minute AI interview with Colaberry';

/** In the Colaberry Enterprise brand (enterpriseClientEmails), like the welcome and sign-in emails. */
export function buildReminderHtml(d: ReminderData): string {
  return buildEnterpriseInterviewReminderHtml({ fullName: d.fullName, company: d.company, meetingWhen: d.meetingWhen }, d.link);
}

export async function sendInterviewReminder(d: ReminderData): Promise<void> {
  // Stop guard R4 stop B: the client-facing reminder throws AutomatedSendBlockedError while automated
  // contact is stopped (or the switch is unreadable). The caller maps that to "claim released, attempt
  // not counted". Ali's brief below goes to staff and is exempt.
  await assertAutomatedSendAllowed('enterprise_interview_reminder');
  await send('enterprise-interview-reminder', 'automated', { to: d.to, subject: REMINDER_SUBJECT, html: buildReminderHtml(d), neverRedirect: true });
}

// --- 2. Ali's meeting brief (the HTML is built by enterpriseIntakeAliBrief) ---

export async function sendAliBrief(subject: string, html: string): Promise<void> {
  await send('enterprise-ali-brief', 'staff', { to: ALI_INBOX, subject, html, neverRedirect: false });
}

// --- 3. "Your demo is ready" (W50.2; sent by enterpriseIntakeReadyEmail) ---
//
// Client emails talk about the demo only (Ali, 2026-12-10), so this is sent only once a demo exists.
// The button is a SIGN-IN link to their own account, never the demo link itself: those
// expire after 12 hours and are never emailed. Their account page mints fresh ones on every visit.
// NEVER REDIRECTED in test mode: it carries a login.

export interface DemoReadyData {
  to: string;
  fullName: string;
  company: string;
  /** /portal/verify?token=...&next=/portal/client, which lands on /ai-project. */
  signInLink: string;
}

export const DEMO_READY_SUBJECT = ENTERPRISE_DEMO_READY_SUBJECT;

/** In the Colaberry Enterprise brand (enterpriseClientEmails): the blue button, never the training red. */
export function buildDemoReadyHtml(d: DemoReadyData): string {
  return buildEnterpriseDemoReadyHtml({ fullName: d.fullName, company: d.company }, d.signInLink);
}

export async function sendDemoReady(d: DemoReadyData): Promise<void> {
  // Stop guard stop B: sent by the 5-minute sweep, so it is automated mail (release 5 purpose).
  await assertAutomatedSendAllowed('enterprise_demo_ready');
  await send('enterprise-demo-ready', 'automated', { to: d.to, subject: DEMO_READY_SUBJECT, html: buildDemoReadyHtml(d), neverRedirect: true });
}
