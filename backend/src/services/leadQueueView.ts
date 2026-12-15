/**
 * Read-only view of the pending Lead Intelligence queue (change request 6f942dff).
 *
 * A builder scoring prospects by hand needs to READ the queue. The Campaigns section cannot give
 * them that: it carries live campaign controls, and the queue's own API sits beside approve,
 * reject and bulk-approve. This service only ever SELECTs.
 *
 * Fields are copied one by one, never spread: lead_data also holds an email address, a phone
 * number and the Apollo id, none of which is an input to the fit score.
 *
 * Failure: a database error propagates to the route, which logs it and answers 500. No retry; it
 * is a page read and the viewer can press Refresh.
 */
import { fn, col } from 'sequelize';
import { z } from 'zod';
import { Campaign, ICPProfile, LeadRecommendation } from '../models';

export const leadQueueQuerySchema = z.object({
  campaign_id: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(25),
});
export type LeadQueueQuery = z.infer<typeof leadQueueQuerySchema>;

export interface LeadQueueItem {
  id: string;
  name: string | null;
  title: string | null;
  company: string | null;
  industry: string | null;
  employee_count: number | null;
  linkedin_url: string | null;
  target_industries: string[];
  app_score: number;
  app_reasoning: string;
  created_at: Date;
}

export interface LeadQueueCampaign {
  id: string;
  name: string;
  status: string | null;
  pending: number;
}

export interface LeadQueueView {
  campaigns: LeadQueueCampaign[];
  items: LeadQueueItem[];
  total: number;
  page: number;
  total_pages: number;
}

/** Only http(s) links reach the page: the value came from an outside data provider. */
export function safeHttpUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

export function toQueueItem(rec: LeadRecommendation, targetIndustries: string[]): LeadQueueItem {
  const d = rec.lead_data || {};
  return {
    id: rec.id,
    name: d.name || null,
    title: d.title || null,
    company: d.company || null,
    industry: d.industry || null,
    employee_count: d.employee_count ?? null,
    linkedin_url: safeHttpUrl(d.linkedin_url),
    target_industries: targetIndustries,
    app_score: rec.program_fit_score,
    app_reasoning: rec.reasoning,
    created_at: rec.created_at,
  };
}

/** Campaigns that have something pending, biggest queue first. */
async function campaignsWithPending(): Promise<LeadQueueCampaign[]> {
  const counts = (await LeadRecommendation.findAll({
    where: { status: 'pending' },
    attributes: ['campaign_id', [fn('COUNT', col('id')), 'pending']],
    group: ['campaign_id'],
    raw: true,
  })) as unknown as Array<{ campaign_id: string; pending: string | number }>;
  if (!counts.length) return [];
  const campaigns = await Campaign.findAll({
    where: { id: counts.map((c) => c.campaign_id) },
    attributes: ['id', 'name', 'status'],
  });
  const byId = new Map(campaigns.map((c) => [String(c.get('id')), c]));
  return counts
    .map((c) => ({
      id: c.campaign_id,
      name: String(byId.get(c.campaign_id)?.get('name') ?? 'Unknown campaign'),
      status: (byId.get(c.campaign_id)?.get('status') as string | undefined) ?? null,
      pending: Number(c.pending),
    }))
    .sort((a, b) => b.pending - a.pending);
}

export async function loadLeadQueue(q: LeadQueueQuery): Promise<LeadQueueView> {
  const [campaigns, { rows, count }] = await Promise.all([
    campaignsWithPending(),
    LeadRecommendation.findAndCountAll({
      where: { status: 'pending', ...(q.campaign_id ? { campaign_id: q.campaign_id } : {}) },
      // id breaks ties, so a prospect cannot repeat or go missing between pages.
      order: [['program_fit_score', 'DESC'], ['created_at', 'DESC'], ['id', 'ASC']],
      limit: q.per_page,
      offset: (q.page - 1) * q.per_page,
    }),
  ]);
  const profileIds = [...new Set(rows.map((r) => r.icp_profile_id))];
  const profiles = profileIds.length
    ? await ICPProfile.findAll({ where: { id: profileIds }, attributes: ['id', 'industries'] })
    : [];
  const industries = new Map(profiles.map((p) => [p.id, p.industries ?? []]));
  return {
    campaigns,
    items: rows.map((r) => toQueueItem(r, industries.get(r.icp_profile_id) ?? [])),
    total: count,
    page: q.page,
    total_pages: Math.ceil(count / q.per_page),
  };
}
