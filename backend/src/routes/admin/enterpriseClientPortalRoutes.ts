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
import { orgIdForIntake, setPortalEnabled, setPortalStage, PortalSwitchRefused } from '../../services/clientPortal/clientPortalSwitch';
import { portalEnabled, portalStage } from '../../services/clientPortal/clientPortalAccess';
import { PORTAL_STAGES } from '../../db/clientPortalTableSpecs';
import {
  listMilestones, createMilestone, updateMilestone, deleteMilestone, createMilestoneSchema, updateMilestoneSchema, MilestoneNotFound,
} from '../../services/clientPortal/staffMilestones';

const router = Router();
const BASE = '/api/admin/enterprise-clients/:id/portal';
const params = z.object({ id: z.string().uuid() });
const switchBody = z.object({ enabled: z.boolean() }).strict();
const stageBody = z.object({ stage: z.enum(PORTAL_STAGES) }).strict();
const milestoneId = (req: Request) => z.string().uuid().parse(req.params.mid);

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
      if (err instanceof PortalSwitchRefused || err instanceof MilestoneNotFound) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  };
}

// The per-client switch and where the pilot stands (EP1.1, EP1.3).
router.get(BASE, requireAdmin, withOrg(async (orgId) => ({ orgId, enabled: await portalEnabled(orgId), stage: await portalStage(orgId) })));
router.put(BASE, requireAdmin, withOrg(async (orgId, req) => setPortalEnabled(orgId, switchBody.parse(req.body).enabled)));
router.put(`${BASE}/stage`, requireAdmin, withOrg(async (orgId, req) => setPortalStage(orgId, stageBody.parse(req.body).stage)));

// Milestones (EP1.3): staff see internal ones too; the client sees only client_visible ones.
router.get(`${BASE}/milestones`, requireAdmin, withOrg(async (orgId) => ({ milestones: await listMilestones(orgId) })));
router.post(`${BASE}/milestones`, requireAdmin, withOrg(async (orgId, req) => createMilestone(orgId, createMilestoneSchema.parse(req.body))));
router.patch(`${BASE}/milestones/:mid`, requireAdmin, withOrg(async (orgId, req) => ({ milestone: await updateMilestone(orgId, milestoneId(req), updateMilestoneSchema.parse(req.body)) })));
router.delete(`${BASE}/milestones/:mid`, requireAdmin, withOrg(async (orgId, req) => { await deleteMilestone(orgId, milestoneId(req)); return { deleted: true }; }));

export default router;
