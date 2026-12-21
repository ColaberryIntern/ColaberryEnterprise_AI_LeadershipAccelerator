/**
 * Platform Operations — the admin surface behind /admin/system/operations.
 *
 * ## Why it is gated on `system`
 *
 * This page answers "what is running, and is it alive" across the whole fleet, naming every
 * scheduled agent, its cadence, its failures and the timers nobody is watching. That is the
 * `system` section by any reading, and `mgmtRoles.ts` already grants `['dashboard','system']`
 * to the `platform` role, which is the role this page was built for. There is a matching
 * `['/api/admin/system/operations', 'system']` row in `mgmtSectionGate.ts`: without it the
 * gate runs first, classifies the path as null and 403s every scoped identity before
 * `requireSection` can admit them.
 *
 * ## Read-only, deliberately
 *
 * Every endpoint here is a GET. The Fleet tab draws buttons that stop, enable and reschedule
 * things, and none of them are wired yet — those are the Controls tab, which is its own
 * phase with its own approval. Shipping the reads first means a person can SEE the fleet
 * before anyone can change it from a browser, which is the safer order.
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { getFleetPanels, DEFAULT_LOOKBACK_DAYS, DEFAULT_WINDOW_HOURS } from '../../services/platformOperations/fleetService';
import { getFailuresPage, DEFAULT_FAILURE_DAYS, DEFAULT_FAILURE_LIMIT } from '../../services/platformOperations/failuresService';
import { FAILURE_SOURCES } from '../../services/platformOperations/failuresTypes';
import { getCoverageNewSince, MAX_LOOKBACK_DAYS } from '../../services/platformOperations/coverageWatch/coverageWatchJob';
import { addDays, centralDate } from '../../services/platformOperations/coverageWatch/coverageWatchRules';

const router = Router();

/**
 * Query contract. Both are bounded rather than free: `window_hours` above a week stops being
 * "is it alive now", and an unbounded `lookback_days` is a full table scan on a page people
 * open when the system is already unwell.
 */
const fleetQuery = z.object({
  window_hours: z.coerce.number().int().min(1).max(168).default(DEFAULT_WINDOW_HOURS),
  lookback_days: z.coerce.number().int().min(1).max(90).default(DEFAULT_LOOKBACK_DAYS),
});

router.get(
  '/api/admin/system/operations/fleet',
  requireSection('system'),
  async (req: Request, res: Response) => {
    const parsed = fleetQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid query',
        code: 'invalid_query',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }

    try {
      const panels = await getFleetPanels({
        windowHours: parsed.data.window_hours,
        lookbackDays: parsed.data.lookback_days,
      });
      res.json(panels);
    } catch (err) {
      // The page is a health surface. If it cannot read, it says so plainly rather than
      // rendering empty panels, which would read as "nothing is scheduled" — the most
      // dangerous wrong answer this tab could give.
      const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
      console.error(JSON.stringify({
        level: 'error',
        service: 'platform-operations',
        event: 'fleet_read_failed',
        outcome: 'failure',
        error_class,
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
      res.status(503).json({
        error: 'The fleet could not be read, so this page cannot tell you whether it is alive.',
        code: 'fleet_unavailable',
        error_class,
      });
    }
  },
);

/**
 * Failures tab query contract. The same bounds as the Fleet read, for the same reason: this
 * page is opened when the system is unwell. `limit` caps rows per source, and the page
 * prints the true per-source counts so a capped list is never read as the whole story.
 */
export const failuresQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(DEFAULT_FAILURE_DAYS),
  source: z.enum(['all', ...FAILURE_SOURCES]).default('all'),
  limit: z.coerce.number().int().min(1).max(200).default(DEFAULT_FAILURE_LIMIT),
});

/**
 * Failures: what broke. View-only: a GET, with no resolve, retry or export (BC 10587657626).
 * Gated on 'system' like the Fleet read, so the platform role that opens this page can read
 * its failures without being handed the whole Intelligence section.
 */
router.get(
  '/api/admin/system/operations/failures',
  requireSection('system'),
  async (req: Request, res: Response) => {
    const parsed = failuresQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid query',
        code: 'invalid_query',
        details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }

    try {
      res.json(await getFailuresPage(parsed.data));
    } catch (err) {
      // An empty list here would read as "nothing broke". Say the read failed instead.
      const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
      console.error(JSON.stringify({
        level: 'error',
        service: 'platform-operations',
        event: 'failures_read_failed',
        outcome: 'failure',
        error_class,
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
      res.status(503).json({
        error: 'The failure records could not be read, so this page cannot tell you what broke.',
        code: 'failures_unavailable',
        error_class,
      });
    }
  },
);

/**
 * "New since last look" query contract (board request 3c247412). `since` is a Central calendar date,
 * defaulting to seven days ago. It may not be in the future, nor more than MAX_LOOKBACK_DAYS back, so the
 * history read stays bounded.
 */
export const newSinceQuery = z.object({
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'since must be YYYY-MM-DD').optional(),
});

/** What changed in timer and registry coverage since a date. Read only, like every route here. */
router.get(
  '/api/admin/system/operations/fleet/new-since',
  requireSection('system'),
  async (req: Request, res: Response) => {
    const parsed = newSinceQuery.safeParse(req.query);
    const today = centralDate(new Date());
    const since = parsed.success ? (parsed.data.since ?? addDays(today, -7)) : '';
    const valid = parsed.success && !Number.isNaN(Date.parse(`${since}T00:00:00Z`)) && addDays(since, 0) === since;
    if (!valid || since > today || since < addDays(today, -MAX_LOOKBACK_DAYS)) {
      res.status(400).json({
        error: `Pick a date between ${addDays(today, -MAX_LOOKBACK_DAYS)} and ${today}.`,
        code: 'invalid_query',
      });
      return;
    }

    try {
      res.json(await getCoverageNewSince(since));
    } catch (err) {
      // An empty panel here would read as "nothing changed". Say the read failed instead.
      const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
      console.error(JSON.stringify({
        level: 'error',
        service: 'platform-operations',
        event: 'coverage_new_since_read_failed',
        outcome: 'failure',
        error_class,
        context: { message: err instanceof Error ? err.message : String(err) },
      }));
      res.status(503).json({
        error: 'The coverage history could not be read, so this panel cannot tell you what changed.',
        code: 'coverage_unavailable',
        error_class,
      });
    }
  },
);

export default router;
