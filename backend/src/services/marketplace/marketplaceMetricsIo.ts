/**
 * marketplaceMetricsIo - reads what marketplaceMetrics needs (MK3.3, CC-20261206-ab28).
 *
 * Two read-only queries (opportunities, then their status events), typed at the call site. No writes, so safe to
 * run any number of times. The weekly briefing line is computed only for the weekly briefing (Monday, deduped per
 * slot per day by executiveBriefingService), so it appears once a week; any failure there is logged and the line is
 * left out: a metrics problem never stops the briefing.
 */
import { computeMetrics, briefingLine, type MarketplaceMetrics } from './marketplaceMetrics';

const QUERY_TIMEOUT_MS = 15000;

export async function loadMetrics(): Promise<MarketplaceMetrics> {
  const { sequelize } = await import('../../config/database');
  const { QueryTypes } = await import('sequelize');
  return sequelize.transaction(async (transaction) => {
    await sequelize.query(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`, { transaction });
    const opps = await sequelize.query<{ id: string; created_at: Date; status: string; budget_max: string | null }>(
      'SELECT id, created_at, status, budget_max FROM marketplace_opportunities', { type: QueryTypes.SELECT, transaction });
    const events = await sequelize.query<{ opportunity_id: string; to_status: string; created_at: Date }>(
      'SELECT opportunity_id, to_status, created_at FROM marketplace_opportunity_events', { type: QueryTypes.SELECT, transaction });
    return computeMetrics(
      opps.map((o) => ({ id: o.id, createdAt: new Date(o.created_at), status: o.status, budgetMax: o.budget_max === null ? null : Number(o.budget_max) })),
      events.map((e) => ({ opportunityId: e.opportunity_id, toStatus: e.to_status, at: new Date(e.created_at) })),
    );
  });
}

/** The marketplace line for a briefing: only the weekly one carries it; null otherwise or on any failure (logged). */
export async function marketplaceBriefingLine(type: 'daily' | 'weekly', load: () => Promise<MarketplaceMetrics> = loadMetrics): Promise<string | null> {
  if (type !== 'weekly') return null;
  try { return briefingLine(await load()); } catch (err) {
    console.warn(JSON.stringify({ level: 'warn', service: 'briefing', event: 'marketplace_metrics_line_failed', outcome: 'failure',
      error_class: (err as Error)?.name ?? 'UnknownError', context: { message: String((err as Error)?.message ?? err).slice(0, 200) } }));
    return null;
  }
}
