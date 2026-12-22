/**
 * RV2.3: what each Needs-attention rule reads, as thin adapters over the services and models that
 * already own the data. No emails or phone numbers leave this file: a subject is an id and a name
 * (or company, or page path).
 */
import { Op, QueryTypes } from 'sequelize';
import { sequelize } from '../../../config/database';
import { EnterpriseIntake, LeadRecommendation } from '../../../models';
import { getLiveDealValues } from '../../revenueFlow/enterpriseDealValueService';
import { listRefunds } from '../../refundService';
import { getTopOpportunities } from '../../opportunityScoringService';
import { getPageFunnel } from '../../visitorAnalytics/pageFunnelService';
import { getSubscriptionAnalytics } from '../../subscriptionAnalyticsService';
import { getRevenueRoomBoard } from '../../revenueRoom/revenueRoomService';
import { THRESHOLDS, type RuleKey } from './attentionConfig';
import type {
  CardInput, ChargeInput, LeadInput, PageInput, ProposalInput, RefundInput, RenewalInput, ReviewInput, StallInput,
} from './attentionRules';

export interface RuleInputs {
  proposalOwed: ProposalInput[];
  paymentFailed: ChargeInput[];
  refundStuck: RefundInput[];
  stallingDeals: StallInput[];
  highIntentUntouched: LeadInput[];
  waitingForReview: ReviewInput[];
  leakyPage: PageInput[];
  renewalsDue: RenewalInput[];
  cannotBeMeasured: CardInput[];
}
export type AttentionSource<K extends RuleKey> = (now: Date) => Promise<RuleInputs[K]>;
export type AttentionSources = { [K in RuleKey]: AttentionSource<K> };

const toDate = (v: unknown): Date | null => (v ? new Date(v as string) : null);
const cents = (dollars: unknown): number | null => (dollars === null || dollars === undefined || Number.isNaN(Number(dollars)) ? null : Math.round(Number(dollars) * 100));
// Activity types that are a person reaching the lead, not the system scoring them.
const HUMAN_TOUCH = ['email_sent', 'call', 'meeting', 'sms'];

const proposalOwed: AttentionSource<'proposalOwed'> = async () => {
  const [rows, deals] = await Promise.all([
    EnterpriseIntake.findAll({
      attributes: ['id', 'company', 'full_name', 'options_email_sent_at', 'proposal_sent_at', 'signed_at', 'lost_at'],
      where: { options_email_sent_at: { [Op.ne]: null }, proposal_sent_at: null, signed_at: null, lost_at: null },
      raw: true,
    }) as unknown as Promise<Array<Record<string, unknown>>>,
    getLiveDealValues(),
  ]);
  const dealBy = new Map(deals.map((d) => [d.enterpriseIntakeId, d.dealValueCents]));
  return rows.map((r) => ({
    id: String(r.id), label: String(r.company || r.full_name || 'Unnamed client'), optionsSentAt: new Date(r.options_email_sent_at as string),
    proposalSentAt: toDate(r.proposal_sent_at), signedAt: toDate(r.signed_at), lostAt: toDate(r.lost_at), dealCents: dealBy.get(String(r.id)) ?? null,
  }));
};

const paymentFailed: AttentionSource<'paymentFailed'> = async (now) => {
  const since = new Date(now.getTime() - THRESHOLDS.paymentFailedDays * 24 * 3600_000);
  const rows = await sequelize.query<{ id: string; label: string | null; amount_cents: string | number; status: string | null; collected: boolean; payment_date: string }>(
    `SELECT c.paysimple_payment_id AS id, e.full_name AS label, c.amount_cents, c.status, c.collected, c.payment_date
       FROM paysimple_charges c
       LEFT JOIN enrollments e ON e.id = c.enrollment_id
      WHERE c.collected = false AND c.payment_date >= :since`,
    { type: QueryTypes.SELECT, replacements: { since } },
  );
  return rows.map((r) => ({ id: String(r.id), label: r.label || 'Unknown payer', amountCents: Number(r.amount_cents) || 0, status: r.status, collected: !!r.collected, paymentDate: new Date(r.payment_date) }));
};

// Reads the 200 newest refunds: a refund stuck behind 200 newer ones is not seen (known limit).
const refundStuck: AttentionSource<'refundStuck'> = async () => (await listRefunds(200))
  .filter((r) => r.status === 'pending')
  .map((r) => ({ id: String(r.id), label: r.customer_name || 'Unknown customer', amountCents: Number(r.amount_cents) || 0, status: r.status, createdAt: new Date(r.created_at) }));

const stallingDeals: AttentionSource<'stallingDeals'> = async () => {
  const lists = await Promise.all(THRESHOLDS.stallRiskLevels.map((level) => getTopOpportunities({ stallRisk: level, limit: 500 })));
  return lists.flatMap((l) => l.rows).map((o) => {
    const r = o as unknown as { lead_id: number; stall_risk: string; projected_revenue: number | null; lead?: { name?: string; company?: string } };
    return { id: String(r.lead_id), label: r.lead?.company || r.lead?.name || `Lead ${r.lead_id}`, stallRisk: r.stall_risk, projectedCents: cents(r.projected_revenue) };
  });
};

const highIntentUntouched: AttentionSource<'highIntentUntouched'> = async () => {
  const rows = await sequelize.query<{ id: number; name: string | null; company: string | null; lead_temperature: string | null; created_at: string; last_contact: string | null }>(
    `SELECT l.id, l.name, l.company, l.lead_temperature, l.created_at,
            GREATEST(
              l.last_contacted_at::timestamptz,
              (SELECT MAX(a.created_at) FROM activities a WHERE a.lead_id = l.id AND a.type::text IN (:touch)),
              (SELECT MAX(c.created_at) FROM communication_logs c WHERE c.lead_id = l.id AND c.direction = 'outbound'
                 AND c.status IN ('sent', 'delivered', 'opened', 'clicked'))
            ) AS last_contact
       FROM leads l
      WHERE l.lead_temperature IN (:temps)`,
    { type: QueryTypes.SELECT, replacements: { touch: HUMAN_TOUCH, temps: [...THRESHOLDS.hotTemperatures] } },
  );
  return rows.map((r) => ({ id: String(r.id), label: r.name || r.company || `Lead ${r.id}`, temperature: r.lead_temperature, lastContactAt: toDate(r.last_contact), createdAt: new Date(r.created_at) }));
};

const waitingForReview: AttentionSource<'waitingForReview'> = async () => {
  const rows = (await LeadRecommendation.findAll({
    attributes: ['id', 'lead_data', 'program_fit_score', 'expected_revenue'],
    where: { status: 'pending', program_fit_score: { [Op.gte]: THRESHOLDS.reviewMinScore } },
    raw: true,
  })) as unknown as Array<{ id: string; lead_data: { name?: string; company?: string } | null; program_fit_score: number; expected_revenue: number | null }>;
  return rows.map((r) => ({ id: String(r.id), label: r.lead_data?.company || r.lead_data?.name || 'Unnamed prospect', score: Number(r.program_fit_score) || 0, expectedCents: cents(r.expected_revenue) }));
};

const leakyPage: AttentionSource<'leakyPage'> = async () => (await getPageFunnel(THRESHOLDS.leakyFunnelDays))
  .map((p) => ({ path: p.page_path, visitors: p.visitors, booked: p.booked }));

const renewalsDue: AttentionSource<'renewalsDue'> = async (now) => (await getSubscriptionAnalytics(now.getTime())).upcomingPayments
  .map((u) => ({ id: u.enrollment_id, label: u.payer_name, amountCents: Number(u.amount) > 0 ? Math.round(Number(u.amount) * 100) : null, dueDate: u.due_date, inDays: u.in_days }));

const cannotBeMeasured: AttentionSource<'cannotBeMeasured'> = async (now) => (await getRevenueRoomBoard(now)).cards
  .map((c) => ({ key: c.key, label: c.label, verdict: c.verdict, status: c.status, drillDownKey: c.drillDownKey }));

export const ATTENTION_SOURCES: AttentionSources = {
  proposalOwed, paymentFailed, refundStuck, stallingDeals, highIntentUntouched, waitingForReview, leakyPage, renewalsDue, cannotBeMeasured,
};
