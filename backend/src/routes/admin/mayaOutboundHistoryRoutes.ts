import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { classifyError } from '../../utils/errorClassifier';
import { listOutboundHistory, outboundHistoryTotals } from '../../services/maya/outboundHistory';
import { pacingRules } from '../../services/maya/outboundPacing';
import { automationControls } from '../../services/maya/outboundAutomationControls';
import { listOutboundUpcoming } from '../../services/maya/outboundUpcoming';

/**
 * Three read-only surfaces beside the approval queue: what already happened, what is prepared
 * but has not reached the queue, and what the rules currently are.
 *
 * ── WHY THESE PATHS DO NOT LIVE UNDER `/outbound/` ──────────────────────────────────────────
 *
 * `mayaOutboundRoutes.ts` owns `GET /api/admin/maya/outbound/:id`, which matches any single
 * segment. A sibling route at `/outbound/history` would resolve to that handler whenever this
 * router happened to be mounted second, and answer `400 A queued message id must be a uuid` for
 * a path that is not an id at all. The repo already pins router mount ORDER in a test precisely
 * because order has broken things before, so rather than add a new dependency on it, these paths
 * are `outbound-history` and `outbound-automation` and cannot collide with anything whatever the
 * mount order turns out to be.
 *
 * ── EVERYTHING HERE IS GET, AND THAT IS THE DESIGN ──────────────────────────────────────────
 *
 * There is no POST, PUT, PATCH or DELETE in this file, and no function imported into it can
 * write. The automation controls are REPORTED here, not set here: auto-approve does not exist
 * yet, and a route that accepted a confidence threshold would be the first half of a mechanism
 * whose second half is a sender that does not wait for a person. When auto-approve is actually
 * built the write path arrives with it, with its own gate and its own tests, not before.
 * `mayaOutboundHistoryRoutes.access.test.ts` reads this file to assert that.
 *
 * ── MASKING, SAME RULE AS NEXT DOOR ─────────────────────────────────────────────────────────
 *
 * No response here carries a raw address. The history list is metadata only and does not carry
 * bodies at all: clicking a history row opens `GET /api/admin/maya/outbound/:id`, the one detail
 * read that already exists, which serves a decided row exactly as it serves a pending one.
 */

const router = Router();

const STATUSES = [
  'pending_approval', 'approved', 'sending', 'sent', 'failed', 'rejected', 'withdrawn', 'expired',
] as const;

const HistoryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  status: z.enum(STATUSES).optional(),
});

const UpcomingQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  window_days: z.coerce.number().int().min(1).max(60).optional(),
});

function badRequest(res: Response, message: string, issues?: z.ZodIssue[]): void {
  res.status(400).json({
    error: message,
    error_class: 'ValidationError',
    issues: issues?.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
}

function fail(res: Response, event: string, err: unknown): void {
  const errorClass = classifyError(err);
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'error', service: 'maya', event, outcome: 'failure',
    error_class: errorClass, context: { message: err instanceof Error ? err.message : String(err) },
  }));
  res.status(500).json({ error: 'Maya outbound history request failed', error_class: errorClass });
}

/**
 * What has been decided, newest first.
 *
 * Any admin may read it. Reading what already went out carries no risk and withholding it carries
 * a real one: an automation nobody can audit is an automation nobody should trust.
 */
router.get('/api/admin/maya/outbound-history', requireAdmin, async (req: Request, res: Response) => {
  const query = HistoryQuery.safeParse(req.query ?? {});
  if (!query.success) {
    badRequest(res, 'limit must be 1 to 200 and status must be a known status', query.error.issues);
    return;
  }
  try {
    const [rows, totals] = await Promise.all([
      listOutboundHistory({ limit: query.data.limit ?? 50, status: query.data.status }),
      outboundHistoryTotals(),
    ]);
    // Returned as the service produced them. The address is already masked there and the raw
    // column never reaches this file, so there is nothing here left to forget to mask.
    res.json({ history: rows, count: rows.length, totals });
  } catch (err) {
    fail(res, 'maya_outbound_history_failed', err);
  }
});

/**
 * What is prepared and has not reached the queue.
 *
 * Read-only, and it cannot promote anything: a message arrives in the approval queue through the
 * render path that creates it, which has a gate on it, and never from this screen. The response
 * carries no body and no raw address, and it carries `promotion`, which states in words whether
 * anything moves these along without a person. That sentence is the point of the surface rather
 * than a footnote: measured on 2026-12-04, nothing does.
 */
router.get('/api/admin/maya/outbound-upcoming', requireAdmin, async (req: Request, res: Response) => {
  const query = UpcomingQuerySchema.safeParse(req.query ?? {});
  if (!query.success) {
    badRequest(res, 'limit must be 1 to 200 and window_days must be 1 to 60', query.error.issues);
    return;
  }
  try {
    const upcoming = await listOutboundUpcoming({
      limit: query.data.limit,
      windowDays: query.data.window_days,
    });
    res.json(upcoming);
  } catch (err) {
    fail(res, 'maya_outbound_upcoming_failed', err);
  }
});

/**
 * The rules as they currently stand, and the honest state of every automation control.
 *
 * This is the panel Ali asked for - *"Add all the controlls I would need to trust the
 * automation"* - in its first, evidence-only form. It states what each control does, what it is
 * set to, and for the ones that are not yet real, that they are not yet real and what has to be
 * true before they become real. A control drawn as settable before it is wired is worse than no
 * control, because the first thing it teaches is that the panel lies.
 */
router.get('/api/admin/maya/outbound-automation', requireAdmin, async (_req: Request, res: Response) => {
  try {
    res.json({ rules: pacingRules(), controls: await automationControls() });
  } catch (err) {
    fail(res, 'maya_outbound_automation_failed', err);
  }
});

export default router;
