/**
 * GET /api/admin/orchestration/health-agent: the read-only Orchestration Health agent view.
 *
 * ONE route, and it is a GET. The section gate (mgmtSectionGate) classifies by PATH, not by
 * method, so the read-only promise of the `orchestration_health` key is kept here: this router
 * must never gain a POST/PUT/PATCH/DELETE. orchestrationHealthAgentRoutes.test.ts walks the
 * router stack and fails if it does.
 *
 * Mounted ahead of orchestrationRoutes; mgmtSectionPaths maps this leaf to
 * `orchestration_health` ahead of the broad `/api/admin/orchestration` -> `program` row.
 */
import { Router, type Request, type Response } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { loadHealthAgentView } from '../../services/orchestration/healthAgentView';

export const HEALTH_AGENT_PATH = '/api/admin/orchestration/health-agent';

const router = Router();

router.get(HEALTH_AGENT_PATH, requireAdmin, async (_req: Request, res: Response) => {
  const started = Date.now();
  try {
    res.json(await loadHealthAgentView());
  } catch (err: unknown) {
    const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'orchestration_health_agent_view_failed',
      duration_ms: Date.now() - started,
      outcome: 'failure',
      error_class,
      context: { message: err instanceof Error ? err.message : String(err) },
    }));
    res.status(500).json({ error: 'Could not load the Orchestration Health agent view.', error_class });
  }
});

export default router;
