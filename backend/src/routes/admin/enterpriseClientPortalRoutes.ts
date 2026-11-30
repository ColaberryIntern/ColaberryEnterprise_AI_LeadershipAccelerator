/**
 * Staff side of the Enterprise Client Portal (EP1.1 onward): /api/admin/enterprise-clients/:id/portal...
 *
 * `:id` is the enterprise intake id the admin page already holds; the company is resolved from it on
 * the server. Mounted in adminIntelligenceMounts.ts right after enterpriseClientsRoutes, i.e. below
 * mgmtSectionGate, and mgmtSectionPaths maps the /api/admin/enterprise-clients prefix to 'revenue', so
 * only staff with the revenue section reach these routes (M0 Q7 default). requireAdmin rejects anyone
 * without an admin token first.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { orgIdForIntake, setPortalEnabled, PortalSwitchRefused } from '../../services/clientPortal/clientPortalSwitch';
import { portalEnabled } from '../../services/clientPortal/clientPortalAccess';

const router = Router();
const BASE = '/api/admin/enterprise-clients/:id/portal';
const params = z.object({ id: z.string().uuid() });
const switchBody = z.object({ enabled: z.boolean() }).strict();

/** Validate :id, resolve the company, map known refusals to their status; anything else is a 500. */
function withOrg(handler: (orgId: string, req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const p = params.safeParse(req.params);
    if (!p.success) return res.status(400).json({ error: 'Invalid enterprise client id' });
    try {
      const orgId = await orgIdForIntake(p.data.id);
      return res.json(await handler(orgId, req));
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid request', issues: err.issues });
      if (err instanceof PortalSwitchRefused) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  };
}

router.get(BASE, requireAdmin, withOrg(async (orgId) => ({ orgId, enabled: await portalEnabled(orgId) })));
router.put(BASE, requireAdmin, withOrg(async (orgId, req) => setPortalEnabled(orgId, switchBody.parse(req.body).enabled)));

export default router;
