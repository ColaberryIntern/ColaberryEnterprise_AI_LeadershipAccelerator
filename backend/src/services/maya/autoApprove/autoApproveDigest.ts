import { randomUUID } from 'crypto';
import { QueryTypes } from 'sequelize';
import { centralClock, centralDayBounds, formatCentral } from '../centralTime';
import { AUTO_APPROVE_DECIDER, type AutoApproveSettings } from './autoApproveSettings';

/**
 * The reviewer's daily digest, in place of a copy of every send (Ali, 2026-12-26: "yes, build Phase 1
 * with the daily digest"). At ~555 sends a day a copy each would be 555 emails in his inbox.
 *
 * One email at 19:10 Central, after the send window closes and the evening sweep has run: the day's
 * totals (sent, failed, withdrawn unsent, still waiting, recipients who have since become unsendable,
 * Explorers who wrote in today), the switch's state, and a random sample of 10 of the day's sends in
 * full, so what went out can still be read.
 *
 * Sent only when copies are on, the mode is 'digest', and something was auto-decided today. Once per
 * Central day through the send-once ledger (`maya-auto-digest-<date>`), so a re-run or a second
 * scheduler instance cannot send two. A notification to our own reviewer, never to a learner.
 */

export const DIGEST_SAMPLE_SIZE = 10;

/**
 * The send-once identity for one digest. `correlation_id` in the ledger is a UUID column: the first
 * live digest (2026-12-27 7:05 PM CT) passed its day key there, Postgres refused the claim, and no
 * digest went out. The day key dedups (business_event_id); the correlation id is a fresh UUID.
 */
export function digestSendIdentity(to: string, subject: string, businessEventId: string) {
  return { recipient: to, subject, businessEventId, correlationId: randomUUID() };
}

export interface DigestSample { recipient: string; deliveredAt: Date | null; subject: string | null; body: string }

export interface DigestFacts {
  day: string;
  sent: number;
  failed: number;
  withdrawnUnsent: number;
  stillPending: number;
  becameUnsendable: number;
  repliedToday: number;
  samples: DigestSample[];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));

/** The Central calendar day, YYYY-MM-DD. */
export function centralDay(now: Date): string {
  const c = centralClock(now);
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
}

/**
 * Fixed per day, counts kept out: the send-once key is (recipient, subject, event id), so a subject
 * that carried the counts would let a re-run after a late send mail a second digest.
 */
export function digestSubject(f: Pick<DigestFacts, 'day'>): string {
  return `[Maya daily digest] Explorer emails for ${f.day}`;
}

export function digestHtml(f: DigestFacts, s: AutoApproveSettings, panelUrl: string): string {
  const row = (label: string, value: string | number) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#57606a">${esc(label)}</td><td style="padding:4px 0"><strong>${esc(String(value))}</strong></td></tr>`;
  const state = s.tripped
    ? `OFF: tripped (${esc(s.tripped.reason)}, ${esc(s.tripped.detail)})`
    : s.enabled ? `on, daily cap ${s.dailyCap}` : 'off';
  const samples = f.samples.map((x, i) =>
    `<div style="border:1px solid #d0d7de;margin:16px 0;padding:12px 14px">`
    + `<div style="font-size:12px;color:#57606a;margin-bottom:8px">${i + 1} of ${f.samples.length}: to ${esc(x.recipient)}`
    + `${x.deliveredAt ? ` at ${esc(formatCentral(x.deliveredAt))}` : ''}<br><strong>${esc(x.subject ?? '')}</strong></div>${x.body}</div>`,
  ).join('');
  return `<div style="font-family:Arial,sans-serif;font-size:14px">`
    + `<p>Maya's Explorer auto-approve for ${esc(f.day)} (Central). Auto-approve is ${state}.</p>`
    + `<table style="border-collapse:collapse;margin-bottom:12px">`
    + row('Sent', f.sent) + row('Failed', f.failed) + row('Withdrawn unsent at end of day', f.withdrawnUnsent)
    + row('Still waiting', f.stillPending) + row('Recipients (last 7 days) now unsubscribed, bounced or do-not-contact', f.becameUnsendable)
    + row('Explorers who wrote in today (their automated email is paused)', f.repliedToday)
    + `</table>`
    + `<p>Didn't like one? Open <a href="${esc(panelUrl)}">Maya's outbound tab</a> and press <em>Flag</em>: that switches auto-approve off.</p>`
    + (f.samples.length ? `<h3 style="font-size:15px;margin-top:20px">A random ${f.samples.length} of today's sends</h3>${samples}` : '')
    + `</div>`;
}

export interface DigestDeps {
  settings: () => Promise<AutoApproveSettings>;
  facts: (now: Date) => Promise<DigestFacts>;
  send: (to: string, subject: string, html: string, businessEventId: string) => Promise<void>;
  panelUrl: () => Promise<string>;
}

export type DigestOutcome = 'sent' | 'copies_off' | 'not_digest_mode' | 'nothing_today';

export async function sendDailyDigest(now: Date = new Date(), deps: DigestDeps = defaultDeps()): Promise<DigestOutcome> {
  const s = await deps.settings();
  if (!s.copyToReviewer) return 'copies_off';
  if (s.copyMode !== 'digest') return 'not_digest_mode';
  const f = await deps.facts(now);
  if (f.sent + f.failed === 0) return 'nothing_today';
  await deps.send(s.copyTo, digestSubject(f), digestHtml(f, s, await deps.panelUrl()), `maya-auto-digest-${f.day}`);
  return 'sent';
}

function defaultDeps(): DigestDeps {
  return {
    settings: async () => (await import('./autoApproveSettings')).readAutoApproveSettings(),
    panelUrl: async () => `${(await import('../../../config/env')).env.frontendUrl.replace(/\/$/, '')}/admin/outbound-approvals`,
    facts: async (now) => {
      const { sequelize } = await import('../../../config/database');
      const { start, end } = centralDayBounds(now);
      const r = { start, end, d: AUTO_APPROVE_DECIDER, week: new Date(now.getTime() - 7 * 86_400_000) };
      const [c] = await sequelize.query<Record<string, string>>(
        `SELECT
           (SELECT COUNT(*) FROM maya_outbound_approvals WHERE decided_by = :d AND status = 'sent' AND decided_at >= :start AND decided_at < :end)::text AS sent,
           (SELECT COUNT(*) FROM maya_outbound_approvals WHERE decided_by = :d AND status = 'failed' AND decided_at >= :start AND decided_at < :end)::text AS failed,
           (SELECT COUNT(*) FROM maya_outbound_approvals WHERE status = 'withdrawn' AND composed_by LIKE 'explorer_growth:%'
              AND decision_note LIKE '%evening sweep%' AND updated_at >= :start AND updated_at < :end)::text AS withdrawn,
           (SELECT COUNT(*) FROM maya_outbound_approvals WHERE status = 'pending_approval' AND composed_by LIKE 'explorer_growth:%')::text AS pending,
           (SELECT COUNT(DISTINCT l.id) FROM maya_outbound_approvals a JOIN leads l ON a.recipient_ref = 'lead:' || l.id::text
             WHERE a.decided_by = :d AND a.status = 'sent' AND a.decided_at >= :week
               AND (l.status IN ('unsubscribed', 'dnd', 'bounced')
                    OR EXISTS (SELECT 1 FROM unsubscribe_events u WHERE u.lead_id = l.id AND u.withdrawn_at IS NULL)))::text AS unsendable,
           (SELECT COUNT(DISTINCT c.lead_id) FROM communication_logs c JOIN explorer_journey_profiles p ON p.lead_id = c.lead_id
             WHERE c.direction = 'inbound' AND c.created_at >= :start AND c.created_at < :end)::text AS replied`,
        { type: QueryTypes.SELECT, replacements: r },
      );
      const samples = await sequelize.query<{ recipient_address: string; delivered_at: Date | null; subject: string | null; body: string }>(
        `SELECT recipient_address, delivered_at, subject, body FROM maya_outbound_approvals
          WHERE decided_by = :d AND status = 'sent' AND decided_at >= :start AND decided_at < :end
          ORDER BY random() LIMIT ${DIGEST_SAMPLE_SIZE}`,
        { type: QueryTypes.SELECT, replacements: r },
      );
      const n = (k: string) => Number(c?.[k] ?? 0);
      return {
        day: centralDay(now), sent: n('sent'), failed: n('failed'), withdrawnUnsent: n('withdrawn'), stillPending: n('pending'),
        becameUnsendable: n('unsendable'), repliedToday: n('replied'),
        samples: samples.map((x) => ({ recipient: x.recipient_address, deliveredAt: x.delivered_at, subject: x.subject, body: x.body })),
      };
    },
    send: async (to, subject, html, businessEventId) => {
      const { sendOnce } = await import('../../email/idempotentSend');
      const { sendPreRenderedEmail } = await import('../../emailService');
      const result = await sendOnce(digestSendIdentity(to, subject, businessEventId), async () => {
        const sent = await sendPreRenderedEmail({ to, subject, html });
        return sent.ok ? { ok: true, messageId: sent.messageId } : { ok: false, error: sent.error, errorClass: sent.errorClass ?? 'ProviderRejected' };
      });
      if (result.outcome === 'failed') throw Object.assign(new Error(`digest not sent: ${result.errorClass}`), { name: result.errorClass });
    },
  };
}
