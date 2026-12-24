/**
 * AN3.1: GET /api/admin/needs-you, the counts behind the sidebar's Needs you group.
 *
 * requireAdmin (token; the sales login is refused here as on every admin route), then the handler, which counts only the
 * rows the caller could open (needsYouService rowVisible: the gate for each row's list API plus that route's own guard).
 * An admin holding none of the rows gets { rows: [] }, not 403. The path is AGNOSTIC in mgmtSectionGate.
 * Read-only: GET only, no query parameters.
 */
import { randomUUID } from 'crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { classifyError } from '../../utils/errorClassifier';
import { buildNeedsYou } from '../../services/needsYou/needsYouService';
import { NEEDS_YOU_KEYS } from '../../services/needsYou/needsYouRows';

export const NEEDS_YOU_PATH = '/api/admin/needs-you';

export const needsYouQuerySchema = z.object({}).strict();

const rowSchema = z.union([
  z.object({ key: z.enum(NEEDS_YOU_KEYS), count: z.number().int().nonnegative() }).strict(),
  z.object({ key: z.enum(NEEDS_YOU_KEYS), count: z.null(), unavailable: z.literal(true), errorClass: z.string().min(1) }).strict(),
]);
/** The response contract, checked at the boundary: in development a mismatch fails loud, in production it is logged. */
export const needsYouResponseSchema = z.object({ rows: z.array(rowSchema) }).strict();

function logJson(level: 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context }));
}

const router = Router();

router.get(NEEDS_YOU_PATH, requireAdmin, async (req: Request, res: Response) => {
  if (!needsYouQuerySchema.safeParse(req.query).success) {
    res.status(400).json({ error: 'This endpoint takes no query parameters.' });
    return;
  }
  const correlationId = req.header('x-correlation-id') || randomUUID();
  const started = Date.now();
  try {
    const body = await buildNeedsYou(req.admin!, { correlationId });
    const check = needsYouResponseSchema.safeParse(body);
    if (!check.success) {
      logJson('error', 'needs_you_contract_violation', { correlation_id: correlationId, error_class: 'ContractViolation', context: { issues: check.error.issues.slice(0, 5) } });
      if (process.env.NODE_ENV !== 'production') {
        res.status(500).json({ error: 'The Needs you counts did not match their contract.' });
        return;
      }
    }
    res.setHeader('X-Correlation-ID', correlationId);
    res.json(body);
  } catch (err: unknown) {
    logJson('error', 'needs_you_failed', { correlation_id: correlationId, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - started });
    res.status(500).json({ error: 'Could not load the Needs you counts.' });
  }
});

export default router;
