/**
 * checkinAccountEmail.ts: the one email a person gets when they check in to a class whose cohort
 * makes accounts at check-in.
 *
 * It does two jobs. It puts the class page on their COMPUTER (they scanned on a phone, and the link
 * arrives in the mailbox they already have open), and it is the note they come back to when they
 * want to start the training.
 *
 * Sent at most once per person per class, by the send-once ledger. A failed send can be retried by
 * checking in again. Every link signs the person in, so the mail is never redirected to a test inbox.
 */
import { TOKENS, cardEyebrow, cardRow, emailShell, escapeHtml, firstName, footerRow, heroRow, logoRow, portalBase, spacerRow } from '../email/acceleratorEmailKit';
import { log } from './log';

const T = TOKENS;

export interface CheckinAccountEmailData { fullName: string; email: string; sessionTitle: string; classLink: string; trainingLink: string; loginLink: string }

export const CHECKIN_ACCOUNT_SUBJECT = 'Your class page and your training account';

const para = (html: string): string =>
  `<p style="margin:0 0 10px;font-family:${T.sans};font-size:15px;line-height:24px;mso-line-height-rule:exactly;color:${T.ink};">${html}</p>`;
const link = (href: string, label: string): string =>
  `<a href="${escapeHtml(href)}" target="_blank" style="color:${T.link};font-weight:700;text-decoration:underline;">${escapeHtml(label)}</a>`;

/** Pure: no I/O. */
export function buildCheckinAccountEmailHtml(d: CheckinAccountEmailData): string {
  const name = firstName(d.fullName);
  const rows = [
    logoRow(),
    heroRow({ eyebrow: 'You are checked in', headline: `${name}, open this on your computer.`,
      subhead: `${d.sessionTitle}. Every prompt and vote shows up on the class page, ready to copy.`, ctaHref: escapeHtml(d.classLink), ctaLabel: 'Open the class page' }),
    spacerRow,
    cardRow([
      cardEyebrow('When you are ready: your training account'),
      para('You also have an account for the full training. Start it whenever you like, at your own pace.'),
      para(`<b>1.</b> ${link(d.trainingLink, 'Open my training')}. It signs you in, so there is no password.`),
      para('<b>2.</b> You land on <b>Today</b>. Do the first card on the page.'),
      para('<b>3.</b> Want to look around? <b>Classroom</b> has every lesson in order.'),
    ].join('')),
    spacerRow,
    cardRow([
      cardEyebrow('Coming back later'),
      para(`The links above work for 24 hours. After that, go to ${link(d.loginLink, d.loginLink.replace(/^https?:\/\//, ''))} and type <b>${escapeHtml(d.email)}</b>. We email you a new one.`),
      para('These links sign in as you, so please do not forward this email.'),
    ].join('')),
    footerRow('Colaberry Training', 'You got this because you checked in to a class with this address.'),
  ].join('\n');
  return emailShell(CHECKIN_ACCOUNT_SUBJECT, 'Open the class page on your computer, and keep this for your training account.', rows);
}

export async function sendCheckinAccountEmail(input: { enrollmentId: string; sessionId: string; sessionTitle: string }): Promise<'sent' | 'skipped' | 'failed'> {
  const ctx = { enrollment_id: input.enrollmentId, session_id: input.sessionId };
  try {
    const { Enrollment } = await import('../../models');
    const enrollment = await Enrollment.findByPk(input.enrollmentId);
    if (!enrollment) return 'failed';
    const { ensurePortalToken } = await import('../portalToken');
    const { sendOnce } = await import('../email/idempotentSend');
    const { guardedSendMail, resolveEmailRecipient, htmlToPlainText, emailHeaders } = await import('../emailService');
    const { readSendOutcome } = await import('../email/sendOutcome');
    const { env } = await import('../../config/env');

    const result = await sendOnce(
      { recipient: enrollment.email, subject: CHECKIN_ACCOUNT_SUBJECT, businessEventId: `checkin-account-${input.sessionId}` },
      async () => {
        const { token } = await ensurePortalToken(enrollment);
        const verify = `${portalBase()}/portal/verify?token=${token}`;
        const html = buildCheckinAccountEmailHtml({
          fullName: enrollment.full_name, email: enrollment.email, sessionTitle: input.sessionTitle,
          classLink: `${verify}&next=${encodeURIComponent(`/portal/class-checkin/${input.sessionId}`)}`,
          trainingLink: verify, loginLink: `${portalBase()}/portal/login`,
        });
        const to = await resolveEmailRecipient(enrollment.email, CHECKIN_ACCOUNT_SUBJECT, { neverRedirect: true });
        const info = await guardedSendMail({
          from: `"Colaberry Training" <${env.emailFrom}>`, to: to.to, subject: to.subject, html,
          text: htmlToPlainText(html), headers: emailHeaders('checkin-account'),
        }, 'login');
        const out = readSendOutcome(info);
        return out.delivered
          ? { ok: true, messageId: info.messageId }
          : { ok: false, errorClass: 'SendBlocked', error: out.reason || 'not sent' };
      },
    );
    if (result.outcome === 'failed') log('error', 'checkin_account_email', 'failure', { ...ctx, error_class: result.errorClass });
    if (result.outcome === 'sent') log('info', 'checkin_account_email', 'success', ctx);
    return result.outcome;
  } catch (err) {
    log('error', 'checkin_account_email', 'failure', ctx, err);
    return 'failed';
  }
}
