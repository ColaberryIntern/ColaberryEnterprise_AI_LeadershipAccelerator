/**
 * GET /api/admin/lead-queue: the pending Lead Intelligence queue, read-only (change request 6f942dff).
 *
 * ONE route, and it is a GET. mgmtSectionGate classifies by PATH, not by method, so the read-only
 * promise of the `lead_queue` key is kept here: this router must never gain a write.
 * leadQueueRoutes.test.ts walks the router stack and fails if it does. Approve and reject stay on
 * /api/admin/lead-recommendations, which is a different prefix and is not granted by this key.
 */
import { Router, type Request, type Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { leadQueueQuerySchema, loadLeadQueue } from '../../services/leadQueueView';

export const LEAD_QUEUE_PATH = '/api/admin/lead-queue';

const router = Router();

router.get(LEAD_QUEUE_PATH, requireSection('lead_queue'), async (req: Request, res: Response) => {
  const parsed = leadQueueQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid campaign or page.' });
    return;
  }
  const started = Date.now();
  try {
    res.json(await loadLeadQueue(parsed.data));
  } catch (err: unknown) {
    const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      service: 'backend',
      event: 'lead_queue_view_failed',
      duration_ms: Date.now() - started,
      outcome: 'failure',
      error_class,
      context: { message: err instanceof Error ? err.message : String(err) },
    }));
    res.status(500).json({ error: 'Could not load the lead queue.' });
  }
});

export default router;
