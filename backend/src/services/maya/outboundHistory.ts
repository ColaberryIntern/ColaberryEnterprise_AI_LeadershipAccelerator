import { Op } from 'sequelize';
import MayaOutboundApproval, { type MayaOutboundStatus } from '../../models/MayaOutboundApproval';
import { maskEmail } from '../../utils/piiRedaction';

/**
 * What already happened: every message that was decided, and who decided it.
 *
 * ── WHY ──────────────────────────────────────────────────────────────────────────────────────
 *
 * Ali, 2026-12-04: *"I should be able to click and see also past emails that have been sent and
 * all the reasoning and explanation etc... for everyone just as I see when I open now."*
 *
 * The queue screen only ever showed `pending_approval`, so the moment a message was approved it
 * vanished from the only surface that could explain it. That makes the automation unauditable in
 * the most basic sense: there was no way to answer "what has she actually sent, and why".
 *
 * ── THIS MODULE ADDS NO NEW READ PATH FOR A BODY ────────────────────────────────────────────
 *
 * The existing single-row read, `GET /api/admin/maya/outbound/:id`, is a `findByPk` with no
 * status filter, so it already serves a sent row with the full body, the brain snapshot and the
 * Governor decision. A history row therefore needs nothing but its id: clicking one opens the
 * same panel a pending one opens, which is exactly what was asked for and also why there is no
 * second detail projection here to drift out of step with the first.
 *
 * ── AND IT IS STILL NOT A BULK SURFACE ──────────────────────────────────────────────────────
 *
 * A list of decided messages cannot decide anything: every row here is terminal or in flight, and
 * the decision routes refuse any row that is not `pending_approval`. There is no decision
 * function in this module and none may be added. `outboundHistory.test.ts` reads this file to
 * assert that, for the same reason `mayaOutboundRoutes.access.test.ts` reads that one.
 */

/** The statuses that mean a decision was made, or attempted. Not `pending_approval`. */
export const DECIDED_STATUSES: readonly MayaOutboundStatus[] = Object.freeze([
  'sent', 'sending', 'approved', 'failed', 'rejected', 'withdrawn', 'expired',
]);

/**
 * Who decided: a person, or the automation.
 *
 * `automation` cannot currently occur and that is load-bearing rather than aspirational. The
 * database rejects a `decided_by` beginning with `system:`, which is the shape an automated
 * approval has, so every decided row in production today is somebody's click. The distinction
 * exists here so that when auto-approve is actually built, the history can say which messages
 * went out without a human, and the screen does not have to be rebuilt to show it.
 */
export type DeciderKind = 'human' | 'automation' | 'nobody';

export function deciderKind(decidedBy: string | null | undefined): DeciderKind {
  const who = String(decidedBy || '').trim();
  if (!who) return 'nobody';
  return who.startsWith('system:') || who === 'unknown' ? 'automation' : 'human';
}

export interface OutboundHistoryRow {
  id: string;
  recipient_ref: string;
  /**
   * `a***@domain`, masked here rather than at the route.
   *
   * Masking at the service boundary and never returning the raw column is what keeps the rule
   * ("an API response carries no PII") true by construction: the raw address is read, masked and
   * dropped inside this function, so a future route that forgets to mask cannot expose it,
   * because it never receives it.
   */
  recipient_masked: string;
  recipient_display: string | null;
  channel: string;
  subject: string | null;
  composed_by: string;
  capability: string;
  correlation_id: string;
  status: MayaOutboundStatus;
  decided_by: string | null;
  decided_at: Date | null;
  decided_by_kind: DeciderKind;
  decision_note: string | null;
  delivered_at: Date | null;
  failure_reason: string | null;
  created_at: Date;
  /** Minutes between the previous delivery and this one, or null for the first / unsent. */
  gap_minutes_since_previous_send: number | null;
}

export interface OutboundHistoryQuery {
  limit?: number;
  /** Narrow to one status, for example only what was rejected. */
  status?: MayaOutboundStatus;
}

/**
 * The decided messages, newest decision first.
 *
 * The gap column is computed here rather than in the screen because it is the thing the pacing
 * rules are about, and a reviewer checking whether pacing is working should not have to subtract
 * timestamps by eye. It is measured between consecutive DELIVERIES, in delivery order, which is
 * not the same as the order rows were decided in when one of them failed at the provider.
 */
export async function listOutboundHistory(
  query: OutboundHistoryQuery = {},
): Promise<OutboundHistoryRow[]> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const status = query.status;

  const rows = await MayaOutboundApproval.findAll({
    where: status
      ? { status }
      : { status: { [Op.in]: DECIDED_STATUSES as MayaOutboundStatus[] } },
    order: [['decided_at', 'DESC'], ['created_at', 'DESC']],
    limit,
  });

  const gaps = deliveryGaps(rows);

  return rows.map((row) => ({
    id: row.id,
    recipient_ref: row.recipient_ref,
    recipient_masked: maskEmail(row.recipient_address),
    recipient_display: row.recipient_display ?? null,
    channel: row.channel,
    subject: row.subject ?? null,
    composed_by: row.composed_by,
    capability: row.capability,
    correlation_id: row.correlation_id,
    status: row.status,
    decided_by: row.decided_by ?? null,
    decided_at: row.decided_at ?? null,
    decided_by_kind: deciderKind(row.decided_by),
    decision_note: row.decision_note ?? null,
    delivered_at: row.delivered_at ?? null,
    failure_reason: row.failure_reason ?? null,
    created_at: row.created_at,
    gap_minutes_since_previous_send: gaps.get(row.id) ?? null,
  }));
}

/**
 * Minutes between each delivery and the one before it, within the rows being returned.
 *
 * Scoped to the page on purpose, and the limitation is stated rather than hidden: the oldest row
 * on a page has no predecessor here even when an earlier delivery exists, so its gap is null
 * rather than a number measured against nothing. A null gap means "not measured on this page",
 * never "sent instantly".
 */
function deliveryGaps(rows: MayaOutboundApproval[]): Map<string, number> {
  const delivered = rows
    .filter((r) => r.delivered_at)
    .map((r) => ({ id: r.id, at: new Date(r.delivered_at as Date).getTime() }))
    .sort((a, b) => a.at - b.at);

  const out = new Map<string, number>();
  for (let i = 1; i < delivered.length; i += 1) {
    out.set(delivered[i].id, Math.round(((delivered[i].at - delivered[i - 1].at) / 60000) * 10) / 10);
  }
  return out;
}

export interface OutboundHistoryTotals {
  sent: number;
  rejected: number;
  failed: number;
  expired: number;
  pending: number;
  /** How many of the decisions were made by a person, and how many were not. */
  decided_by_human: number;
  decided_by_automation: number;
}

/** The counts the screen puts above the list, so a reader is not left counting rows. */
export async function outboundHistoryTotals(): Promise<OutboundHistoryTotals> {
  const [sent, rejected, failed, expired, pending, automation] = await Promise.all([
    MayaOutboundApproval.count({ where: { status: 'sent' } }),
    MayaOutboundApproval.count({ where: { status: 'rejected' } }),
    MayaOutboundApproval.count({ where: { status: 'failed' } }),
    MayaOutboundApproval.count({ where: { status: 'expired' } }),
    MayaOutboundApproval.count({ where: { status: 'pending_approval' } }),
    // Counted positively rather than inferred by subtraction: if an automated approval ever does
    // appear, it must show up as its own number and not be absorbed into the human total.
    MayaOutboundApproval.count({
      where: {
        decided_by: { [Op.or]: [{ [Op.like]: 'system:%' }, { [Op.eq]: 'unknown' }] },
      },
    }),
  ]);
  const decidedTotal = sent + rejected + failed;
  return {
    sent,
    rejected,
    failed,
    expired,
    pending,
    decided_by_human: Math.max(decidedTotal - automation, 0),
    decided_by_automation: automation,
  };
}
