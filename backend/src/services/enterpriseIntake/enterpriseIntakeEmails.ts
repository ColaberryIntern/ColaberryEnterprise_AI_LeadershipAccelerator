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

export const ALI_INBOX = 'ali@colaberry.com';

export class EmailNotSent extends Error {
  error_class = 'UpstreamUnavailable';
  constructor(reason: string) {
    super(`email not sent: ${reason}`);
    this.name = 'EmailNotSent';
  }
}

const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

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

export function buildReminderHtml(d: ReminderData): string {
  const first = escapeHtml(String(d.fullName || '').trim().split(/\s+/)[0] || 'there');
  return [
    '<div style="font-family: arial, sans-serif; font-size: 15px; color: #1a202c; line-height: 1.6; max-width: 560px">',
    `<p>Hi ${first},</p>`,
    `<p>This is the time you picked for your AI interview about ${escapeHtml(d.company || 'your pilot')}. It takes about 10 minutes, and it replaces the discovery call: one person with the answers, instead of everyone in a meeting.</p>`,
    `<p><a href="${escapeHtml(d.link)}" style="display:inline-block;background:#2E6A86;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">Start my interview</a></p>`,
    d.meetingWhen
      ? `<p>Your meeting with our Business Development team is on <strong>${escapeHtml(d.meetingWhen)}</strong>. We use your interview to research your company and draft your pilot options before then.</p>`
      : '<p>We use your interview to research your company and draft your pilot options before we meet.</p>',
    '<p style="color:#4a5568;font-size:13px">You can also add research of your own on the same page.</p>',
    '<p>Colaberry</p>',
    '</div>',
  ].join('\n');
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

// --- 3. "Your Command Center and demo are ready" (W50.2; sent by enterpriseIntakeReadyEmail) ---
//
// The button is a SIGN-IN link to their own account, never the Command Center or demo link: those
// expire after 12 hours and are never emailed. Their account page mints fresh ones on every visit.
// NEVER REDIRECTED in test mode: it carries a login.

export interface DemoReadyData {
  to: string;
  fullName: string;
  company: string;
  /** /portal/verify?token=...&next=/portal/client, which lands on /ai-project. */
  signInLink: string;
  /** False when only the Command Center built; the email then does not promise a demo. */
  hasDemo: boolean;
}

export const demoReadySubject = (hasDemo: boolean): string =>
  hasDemo ? 'Your Command Center and demo are ready' : 'Your Command Center is ready';

export function buildDemoReadyHtml(d: DemoReadyData): string {
  const first = escapeHtml(String(d.fullName || '').trim().split(/\s+/)[0] || 'there');
  const company = escapeHtml(d.company || 'your company');
  const what = d.hasDemo ? 'Command Center and working demo' : 'Command Center';
  return [
    '<div style="font-family: arial, sans-serif; font-size: 15px; color: #1a202c; line-height: 1.6; max-width: 560px">',
    `<p>Hi ${first},</p>`,
    `<p>Your ${what} for ${company} ${d.hasDemo ? 'are' : 'is'} ready, built from your AI interview.</p>`,
    '<p>The Command Center shows the process you described, split into the steps AI does and the points where a person verifies, validates or approves.'
      + (d.hasDemo ? ' The demo runs that process so you can try it.' : '') + '</p>',
    `<p><a href="${escapeHtml(d.signInLink)}" style="display:inline-block;background:#C20E1E;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">Open my ${d.hasDemo ? 'Command Center and demo' : 'Command Center'}</a></p>`,
    '<p>The button signs you in to your Colaberry account. From there you can also invite colleagues to look at it with you.</p>',
    '<p style="color:#4a5568;font-size:13px">The sign-in link works for at least 7 days. After that, request a new one at enterprise.colaberry.ai/portal/login.</p>',
    '<p>Colaberry</p>',
    '</div>',
  ].join('\n');
}

export async function sendDemoReady(d: DemoReadyData): Promise<void> {
  // Stop guard stop B: sent by the 5-minute sweep, so it is automated mail (release 5 purpose).
  await assertAutomatedSendAllowed('enterprise_demo_ready');
  await send('enterprise-demo-ready', 'automated', { to: d.to, subject: demoReadySubject(d.hasDemo), html: buildDemoReadyHtml(d), neverRedirect: true });
}
