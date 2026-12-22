/**
 * RV2.4: the Today screen's cash routes.
 *   GET /api/admin/revenue-hub/cash-today  the month against its target and the last 12 weeks
 *   PUT /api/admin/revenue-hub/target      set or clear the monthly net-cash target
 *
 * Same order as every revenue-hub route: requireAdmin (token), requireAnyRevenueSection, then the
 * Revenue section itself (cash is Revenue-only), and for the PUT an owner or admin (mayEditTargets,
 * the Admissions & Ops rule; an agent acting through a session never edits). The path is AGNOSTIC
 * in mgmtSectionGate, so these checks are the real access control.
 *
 * Kept apart from revenueHubRoutes.ts, which stays GET-only (its test walks the stack).
 */
import { randomUUID } from 'crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { adminAllowedSections, requireAdmin } from '../../middlewares/authMiddleware';
import { requireAnyRevenueSection } from '../../middlewares/requireAnyRevenueSection';
import { SECTION_DENIED, SECTION_DENIED_CODE } from '../../middlewares/mgmtSectionGate';
import { classifyError } from '../../utils/errorClassifier';
import { mayEditTargets } from '../../services/admissionsOps/today/targets';
import { buildCashToday } from '../../services/revenueHub/today/cashTodayService';
import { TargetInput, saveTarget } from '../../services/revenueHub/today/targetStore';

export const CASH_TODAY_PATH = '/api/admin/revenue-hub/cash-today';
export const TARGET_PATH = '/api/admin/revenue-hub/target';

const cents = z.number().int();
const progressSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('unset') }).strict(),
  z.object({ state: z.literal('met'), targetCents: cents, netCents: cents }).strict(),
  z.object({ state: z.literal('short'), targetCents: cents, netCents: cents, gapCents: cents, perDayCents: cents }).strict(),
]);

/** The response contract, checked at the boundary (development fails loud, production logs). */
export const cashTodayResponseSchema = z.object({
  timezone: z.string(),
  source: z.string().min(1),
  month: z.object({ label: z.string(), start: z.string().datetime(), end: z.string().datetime(), daysLeft: z.number().int().min(1), collectedCents: cents, netCents: cents }).strict(),
  targetDollars: z.number().int().min(0).nullable(),
  targetUnavailable: z.boolean(),
  progress: progressSchema,
  weeks: z.array(z.object({ start: z.string().datetime(), end: z.string().datetime(), label: z.string(), membershipsCents: cents, depositsCents: cents, refundsCents: cents }).strict()).length(12),
  mayEdit: z.boolean(),
}).strict();

function logJson(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'backend', event, ...context });
  if (level === 'info') console.log(line); else console.error(line);
}

function requireRevenueSection(req: Request, res: Response, next: NextFunction): void {
  if (!adminAllowedSections(req.admin!).includes('revenue')) {
    res.status(403).json({ error: SECTION_DENIED, code: SECTION_DENIED_CODE });
    return;
  }
  next();
}

const actorOf = (req: Request): 'agent' | 'person' => (String(req.header('x-ops-actor') ?? '').toLowerCase() === 'agent' ? 'agent' : 'person');

const router = Router();

router.get(CASH_TODAY_PATH, requireAdmin, requireAnyRevenueSection, requireRevenueSection, async (req: Request, res: Response) => {
  if (Object.keys(req.query).length) {
    res.status(400).json({ error: 'This endpoint takes no query parameters.' });
    return;
  }
  const correlationId = req.header('x-correlation-id') || randomUUID();
  const started = Date.now();
  try {
    const body = { ...(await buildCashToday({ log: (event, ctx) => logJson('warn', event, { correlation_id: correlationId, ...ctx }) })), mayEdit: mayEditTargets(req.admin, actorOf(req)) };
    const check = cashTodayResponseSchema.safeParse(body);
    if (!check.success) {
      logJson('error', 'revenue_hub_contract_violation', { correlation_id: correlationId, error_class: 'ContractViolation', context: { endpoint: 'cash-today', issues: check.error.issues.slice(0, 5) } });
      if (process.env.NODE_ENV !== 'production') {
        res.status(500).json({ error: 'The cash summary did not match its contract.' });
        return;
      }
    }
    res.setHeader('X-Correlation-ID', correlationId);
    res.json(body);
  } catch (err: unknown) {
    logJson('error', 'revenue_hub_cash_today_failed', { correlation_id: correlationId, outcome: 'failure', error_class: classifyError(err), duration_ms: Date.now() - started });
    res.status(500).json({ error: 'Could not load the cash summary.' });
  }
});

router.put(TARGET_PATH, requireAdmin, requireAnyRevenueSection, requireRevenueSection, async (req: Request, res: Response) => {
  if (!mayEditTargets(req.admin, actorOf(req))) {
    res.status(403).json({ error: 'Only an owner or admin sets the cash target.' });
    return;
  }
  const parsed = TargetInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'The target must be whole dollars from 0 to 100,000,000, or null to clear it.' });
    return;
  }
  const correlationId = req.header('x-correlation-id') || randomUUID();
  try {
    await saveTarget(parsed.data.dollars, req.admin?.sub);
    logJson('info', 'revenue_hub_target_saved', { correlation_id: correlationId, outcome: 'success', context: { cleared: parsed.data.dollars === null } });
    res.setHeader('X-Correlation-ID', correlationId);
    res.json({ targetDollars: parsed.data.dollars });
  } catch (err: unknown) {
    logJson('error', 'revenue_hub_target_save_failed', { correlation_id: correlationId, outcome: 'failure', error_class: classifyError(err) });
    res.status(500).json({ error: 'Could not confirm the target was saved. Reload to see the current value.' });
  }
});

export default router;
