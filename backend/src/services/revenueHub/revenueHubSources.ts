/**
 * RV2.1: the eight sources behind the summary, each a thin call into the service that already owns
 * that number (never the HTTP route, never a copy of its SQL). The composer runs only the sources
 * whose fields the viewer may see, each under its own timeout.
 *
 * Every adapter returns plain numbers in the field's unit (counts, or integer cents), or a
 * `NotMeasured` when the source answered but cannot give that number for the requested brand.
 */
import { getVisitorDashboard, getSitesBreakdown } from '../visitorAnalyticsService';
import { getLeadStats } from '../leadService';
import { loadLeadQueue } from '../leadQueueView';
import { getForecastProjections } from '../opportunityScoringService';
import { getRevenuePayments } from '../revenuePaymentsService';
import { getSubscriptionAnalytics } from '../subscriptionAnalyticsService';
import { annualizedRevenueCents } from '../commercialization/commercializationBoardService';
import { EnterpriseIntake } from '../../models';
import type { BrandKey } from '../revenueFlow/revenueBrandVocabulary';
import type { FieldKey, SourceKey } from './revenueHubFields';
import { WINDOW_DAYS, cashInWindow, enterpriseCounts, toCents, visitorsForBrand, type IntakeStageFields, type Window } from './revenueHubMath';

export interface NotMeasured { notMeasured: string }
export type SourceValue = number | NotMeasured;
export type SourceResult = Partial<Record<FieldKey, SourceValue>>;
export interface SourceContext { now: Date; window: Window; brand: BrandKey | null }
export type Source = (ctx: SourceContext) => Promise<SourceResult>;

const visitors: Source = async ({ brand }) => {
  if (!brand) {
    const d = await getVisitorDashboard(WINDOW_DAYS);
    return { visitors30d: Number(d.unique_visitors || 0) };
  }
  const n = visitorsForBrand(await getSitesBreakdown(WINDOW_DAYS), brand);
  return { visitors30d: n === null ? { notMeasured: `No tracked site belongs to ${brand}` } : n };
};

const leads: Source = async () => {
  const stats = await getLeadStats();
  return { leadsTotal: Number(stats.total || 0) };
};

// The queue's own definition of pending (status 'pending', every campaign), one row fetched.
const queue: Source = async () => {
  const view = await loadLeadQueue({ page: 1, per_page: 1 });
  return { queuePending: Number(view.total || 0) };
};

const pipeline: Source = async () => {
  const f = await getForecastProjections();
  const open = f.by_level.reduce((n, l) => n + Number(l.count || 0), 0);
  return { pipelineOpen: open, pipelineWeighted: toCents(Number(f.weighted_pipeline_value || 0)) };
};

const enterprise: Source = async () => {
  const rows = (await EnterpriseIntake.findAll({
    attributes: ['lost_at', 'signed_at', 'proposal_sent_at', 'options_email_sent_at', 'researched_at', 'understanding_id'],
    raw: true,
  })) as unknown as IntakeStageFields[];
  const c = enterpriseCounts(rows);
  return { enterpriseInFlight: c.inFlight, enterpriseSigned: c.signed };
};

const payments: Source = async ({ window }) => {
  const { transactions } = await getRevenuePayments();
  const c = cashInWindow(transactions, window);
  return { cashCollected30d: c.collected, cashNet30d: c.net };
};

const subscriptions: Source = async ({ now }) => {
  const { kpis } = await getSubscriptionAnalytics(now.getTime());
  return { mrr: toCents(Number(kpis.mrr || 0)), activeSubscribers: Number(kpis.activeSubscribers || 0) };
};

const booked: Source = async () => {
  const { cents } = await annualizedRevenueCents();
  return { bookedAnnualized: Number(cents || 0) };
};

export const SOURCES: Record<SourceKey, Source> = {
  visitors, leads, queue, pipeline, enterprise, payments, subscriptions, booked,
};
