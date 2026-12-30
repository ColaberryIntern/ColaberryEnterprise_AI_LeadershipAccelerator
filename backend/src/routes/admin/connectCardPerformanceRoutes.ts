import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { UnknownSourceError, cardPerformance, setSourceCost, type CardPerformanceDeps } from '../../services/synapseConnect/cardPerformance';
import { sequelizeCardPerformanceStore } from '../../services/synapseConnect/cardPerformanceStore';
import { sendValidated } from '../campusRoutes';
import { CardPerformanceResponse } from '../../schemas/cardPerformanceResponseSchema';

/**
 * Card performance (Ali 2026-12-30): the admin page's API. Same guards as the rest of /api/admin/connect
 * (requireAdmin 401/403, requireSection('synapse_connect') 403, requireConnectOperator 403), mounted inside
 * createConnectAdminRouter, so with ENABLE_SYNAPSE_CONNECT off every path here is a 404.
 *
 *   GET   /api/admin/connect/card-performance?days=7|30|90[&source=<slug>]
 *         the report (default 30 days; any other value is a 400). source scopes the whole report to one source, event
 *         or run; a slug no source has is a 400.
 *   PATCH /api/admin/connect/sources/:id/cost   { cost_cents: integer >= 0 }; idempotent (same value, same row)
 */
export const CARD_PERFORMANCE_PATH = '/api/admin/connect/card-performance';
export const SOURCE_COST_PATH = '/api/admin/connect/sources/:id/cost';

/** The slug shape field_lead_sources uses (letters, digits, hyphens); checked against real slugs in the service. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,159}$/;
export const PerformanceQuery = z.object({
  days: z.enum(['7', '30', '90']).default('30').transform((d) => Number(d) as 7 | 30 | 90),
  source: z.string().trim().toLowerCase().regex(SLUG).optional(),
}).strict();

/** $10M ceiling: a typo with extra zeros is refused rather than turned into a ROI. */
export const MAX_COST_CENTS = 1_000_000_000;
export const CostBody = z.object({ cost_cents: z.number().int().min(0).max(MAX_COST_CENTS) }).strict();
const idParam = z.object({ id: z.string().uuid() }).strict();

const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export function createConnectCardPerformanceRouter(deps?: CardPerformanceDeps): Router {
  const router = Router();
  const d: CardPerformanceDeps = deps ?? { store: sequelizeCardPerformanceStore, now: () => new Date() };
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];

  router.get(CARD_PERFORMANCE_PATH, ...guard, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const q = PerformanceQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Choose 7, 30 or 90 days, and a source from the list.' }); return; }
    try {
      const report = await cardPerformance({ days: q.data.days, source: q.data.source ?? null }, d);
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, CardPerformanceResponse, report, 'synapse_connect_card_performance');
      logConnect({ level: 'info', event: 'synapse_connect_card_performance_served', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { days: q.data.days, source: q.data.source ?? null, visits: report.kpis.visits, excluded_internal: report.excluded.internal_sessions, excluded_scanner: report.excluded.scanner_sessions } });
    } catch (err) {
      if (err instanceof UnknownSourceError) { res.status(400).json({ error: 'That source does not exist.', error_class: err.errorClass }); return; }
      logConnect({ level: 'error', event: 'synapse_connect_card_performance_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
        errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'The card report could not load. Try again.' });
    }
  });

  router.patch(SOURCE_COST_PATH, ...guard, async (req: Request, res: Response) => {
    const correlationId = correlationIdOf(res);
    const params = idParam.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: 'Invalid source id.' }); return; }
    const body = CostBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: 'Enter the cost as whole cents, zero or more.' }); return; }
    try {
      const found = await setSourceCost(params.data.id, body.data.cost_cents, d);
      if (!found) { res.status(404).json({ error: 'That source does not exist.' }); return; }
      logConnect({ level: 'info', event: 'synapse_connect_source_cost_set', correlationId, outcome: 'success',
        context: { source_id: params.data.id, cost_cents: body.data.cost_cents } });
      res.json({ source_id: params.data.id, cost_cents: body.data.cost_cents });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_source_cost_failed', correlationId, outcome: 'failure', errorClass: failClass(err),
        context: { message: (err as Error)?.message?.slice(0, 200) } });
      res.status(500).json({ error: 'The cost could not be saved. Try again.' });
    }
  });

  return router;
}
