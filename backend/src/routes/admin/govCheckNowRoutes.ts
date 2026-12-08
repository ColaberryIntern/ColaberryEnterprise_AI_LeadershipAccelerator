import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { lookupGovContractsContainer } from '../../scripts/lib/factoryDemoContainer';
import { checkStatus, parseKeys, startCheckNow, MAX_KEYS } from '../../services/factory/govCheckNow';

/**
 * Check now (GV1.1, Gov Contracts process Release 1). Behind the admin sign-in and the program section, like every
 * qualification route. Its own path (qualification-check-now) so it can never be read as a :canonicalOpportunityId.
 *
 *   POST /api/admin/factory/qualification-check-now        { keys: ['gws:<uuid>', ...] } (1..50)
 *        202 { results: [{ key, state: started|checking|done|no_zip|exhausted|failed }] }   400 bad keys   503 no workspace
 *   GET  /api/admin/factory/qualification-check-now?keys=gws:a,gws:b
 *        200 { results: [{ key, band, label, reasons[], verdict, coveragePct, title, agency, closeDate, daysLeft }] }
 *
 * The gov-pursuit-morning skill calls these right after uploadZips (scripts/checkNow.js) and renders the bands as a page.
 */
const router = Router();
const Body = z.object({ keys: z.array(z.string().max(60)).min(1).max(MAX_KEYS) }).strict();

function logFail(event: string, err: unknown): void {
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event, outcome: 'failure',
    error_class: (err as Error)?.constructor?.name || 'Error', context: { message: String((err as Error)?.message || '').slice(0, 300) } }));
}

async function tenantOrFail(res: Response): Promise<string | null> {
  const container = await lookupGovContractsContainer();
  if (!container) { res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return null; }
  return container.tenant.id;
}

const badKeys = (res: Response) => res.status(400).json({ error: `Send 1 to ${MAX_KEYS} bid keys, each gws:<uuid>.`, error_class: 'ValidationError' });

router.post('/api/admin/factory/qualification-check-now', requireSection('program'), async (req: Request, res: Response) => {
  const body = Body.safeParse(req.body ?? {});
  const keys = body.success ? parseKeys(body.data.keys) : null;
  if (!keys) { badKeys(res); return; }
  try {
    const tenantId = await tenantOrFail(res);
    if (!tenantId) return;
    res.status(202).json({ results: await startCheckNow(tenantId, keys) });
  } catch (err) { logFail('gov_check_now_route_failed', err); res.status(500).json({ error: 'Could not start the check.' }); }
});

router.get('/api/admin/factory/qualification-check-now', requireSection('program'), async (req: Request, res: Response) => {
  const keys = parseKeys(typeof req.query.keys === 'string' ? req.query.keys : null);
  if (!keys) { badKeys(res); return; }
  try {
    const tenantId = await tenantOrFail(res);
    if (!tenantId) return;
    res.json({ results: await checkStatus(tenantId, keys) });
  } catch (err) { logFail('gov_check_now_status_route_failed', err); res.status(500).json({ error: 'Could not read the check.' }); }
});

export default router;
