/**
 * The reviewer's copy of one auto-approved Explorer email.
 *
 * Ali asked to be BCC'd (2026-12-21). A true envelope BCC was measured and rejected for this path:
 * `devEmailGuard.ts` rewrites to/cc/bcc but not the SMTP envelope, so an envelope copy on a dev
 * machine could still reach the real recipient. A SEPARATE copy is safer and more useful: its
 * subject names who received it, its header says how to stop it, and it goes through the same
 * send-once ledger, keyed per approval, so a retried tick cannot send Ali two copies.
 *
 * It is a NOTIFICATION to our own reviewer, not a second message to the learner. The learner's
 * address appears only inside Ali's own inbox.
 */

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));

export function copySubject(recipient: string, subject: string | null): string {
  return `[Maya auto-sent to ${recipient}] ${subject ?? ''}`.trim().slice(0, 250);
}

export function copyHtml(p: { recipient: string; sentAt: string; panelUrl: string; body: string }): string {
  return `<div style="font-family:Arial,sans-serif;font-size:14px;border:1px solid #d0d7de;background:#f6f8fa;padding:12px 14px;margin-bottom:16px">`
    + `<strong>Maya auto-sent this to ${esc(p.recipient)}</strong> at ${esc(p.sentAt)}, under your Explorer auto-approve setting.<br>`
    + `Didn't like it? Open <a href="${esc(p.panelUrl)}">Maya's outbound tab</a> and press <em>Flag</em> on it: that switches auto-approve off.`
    + `</div>${p.body}`;
}

export async function sendReviewerCopy(approvalId: string, to: string): Promise<void> {
  const { default: MayaOutboundApproval } = await import('../../../models/MayaOutboundApproval');
  const row = await MayaOutboundApproval.findByPk(approvalId);
  if (!row || row.status !== 'sent') return;
  const { env } = await import('../../../config/env');
  const { formatCentral } = await import('../centralTime');
  const { sendOnce } = await import('../../email/idempotentSend');
  const { sendPreRenderedEmail } = await import('../../emailService');
  const subject = copySubject(row.recipient_address, row.subject);
  const html = copyHtml({
    recipient: row.recipient_address,
    sentAt: formatCentral(row.delivered_at ? new Date(row.delivered_at) : new Date()),
    panelUrl: `${env.frontendUrl.replace(/\/$/, '')}/admin/outbound-approvals`,
    body: row.body,
  });
  const result = await sendOnce(
    { recipient: to, subject, businessEventId: `maya-auto-copy-${row.id}`, correlationId: row.correlation_id },
    async () => {
      const sent = await sendPreRenderedEmail({ to, subject, html });
      return sent.ok ? { ok: true, messageId: sent.messageId } : { ok: false, error: sent.error, errorClass: sent.errorClass ?? 'ProviderRejected' };
    },
  );
  if (result.outcome === 'failed') throw Object.assign(new Error(`copy not sent: ${result.errorClass}`), { name: result.errorClass });
}
