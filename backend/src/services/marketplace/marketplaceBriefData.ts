/**
 * marketplaceBriefData - the database reads behind the marketplace Brief (MK2.2, CC-20261206-ab28). Kept apart from
 * marketplaceBrief.ts so the page renderer stays pure. Every read is a single parameterized query; a failure propagates
 * (the route logs it and answers 500 with board copy). Ids come from the scorer's own stored matches, never from input.
 */
import { sequelize } from '../../config/database';
import { pricingFromRow } from '../factory/serviceOfferingPricing';
import { getOpportunity } from './opportunityRepo';
import { loadMarketplaceBrief, type BriefCaseStudy, type BriefEvent, type BriefLoadDeps, type BriefService, type MarketplaceBriefData } from './marketplaceBrief';

const APP_URL = () => (process.env.FRONTEND_URL || 'https://enterprise.colaberry.ai').replace(/\/+$/, '');

export const briefLoadDeps: BriefLoadDeps = {
  opportunity: (id) => getOpportunity(id),
  async services(ids): Promise<BriefService[]> {
    const [rows] = await sequelize.query(
      'SELECT id, name, description, price_min, price_max, price_unit, typical_weeks, demo_url, deposit_usd FROM service_offerings WHERE id = ANY($1::uuid[])',
      { bind: [ids] },
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id), name: String(r.name), description: (r.description as string | null) ?? null, ...pricingFromRow(r),
    }));
  },
  async caseStudies(ids): Promise<BriefCaseStudy[]> {
    const [rows] = await sequelize.query('SELECT id, title FROM case_studies WHERE id = ANY($1::uuid[])', { bind: [ids] });
    return (rows as Array<{ id: string; title: string }>).map((r) => ({ id: r.id, title: r.title, url: `${APP_URL()}/admin/case-studies/${r.id}` }));
  },
  async events(id): Promise<BriefEvent[]> {
    const [rows] = await sequelize.query(
      'SELECT from_status, to_status, actor, note, created_at FROM marketplace_opportunity_events WHERE opportunity_id = $1 ORDER BY created_at, id',
      { bind: [id] },
    );
    return (rows as Array<{ from_status: string | null; to_status: string; actor: string; note: string | null; created_at: Date | string }>).map((r) => ({
      fromStatus: r.from_status, toStatus: r.to_status, actor: r.actor, note: r.note, at: new Date(r.created_at),
    }));
  },
};

export function loadBriefData(id: string): Promise<MarketplaceBriefData | null> {
  return loadMarketplaceBrief(id, briefLoadDeps);
}
