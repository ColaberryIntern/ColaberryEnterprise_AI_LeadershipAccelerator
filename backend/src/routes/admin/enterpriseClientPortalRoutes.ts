/**
 * Staff side of the Enterprise Client Portal (EP1.1 onward): /api/admin/enterprise-clients/:id/portal...
 *
 * `:id` is the enterprise intake id the admin page already holds; the company is resolved from it on
 * the server (enterpriseClientPortalShared.ts). Mounted in adminIntelligenceMounts.ts right after
 * enterpriseClientsRoutes, i.e. below mgmtSectionGate, and mgmtSectionPaths maps the
 * /api/admin/enterprise-clients prefix to 'revenue', so only staff with the revenue section reach these
 * routes (M0 Q7 default). requireAdmin rejects anyone without an admin token first.
 * Files and requests (EP1.5) live in enterpriseClientPortalFileRoutes.ts.
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { setPortalEnabled, setPortalStage } from '../../services/clientPortal/clientPortalSwitch';
import { portalEnabled, portalStage } from '../../services/clientPortal/clientPortalAccess';
import { PORTAL_STAGES } from '../../db/clientPortalTableSpecs';
import { listMilestones, createMilestone, updateMilestone, deleteMilestone, createMilestoneSchema, updateMilestoneSchema } from '../../services/clientPortal/staffMilestones';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const switchBody = z.object({ enabled: z.boolean() }).strict();
const stageBody = z.object({ stage: z.enum(PORTAL_STAGES) }).strict();

// The per-client switch and where the pilot stands (EP1.1, EP1.3).
router.get(BASE, requireAdmin, withOrg(async (orgId) => ({ orgId, enabled: await portalEnabled(orgId), stage: await portalStage(orgId) })));
router.put(BASE, requireAdmin, withOrg(async (orgId, req) => setPortalEnabled(orgId, switchBody.parse(req.body).enabled)));
router.put(`${BASE}/stage`, requireAdmin, withOrg(async (orgId, req) => setPortalStage(orgId, stageBody.parse(req.body).stage)));

// Milestones (EP1.3): staff see internal ones too; the client sees only client_visible ones.
router.get(`${BASE}/milestones`, requireAdmin, withOrg(async (orgId) => ({ milestones: await listMilestones(orgId) })));
router.post(`${BASE}/milestones`, requireAdmin, withOrg(async (orgId, req) => createMilestone(orgId, createMilestoneSchema.parse(req.body))));
router.patch(`${BASE}/milestones/:mid`, requireAdmin, withOrg(async (orgId, req) => ({ milestone: await updateMilestone(orgId, uuidParam(req, 'mid'), updateMilestoneSchema.parse(req.body)) })));
router.delete(`${BASE}/milestones/:mid`, requireAdmin, withOrg(async (orgId, req) => { await deleteMilestone(orgId, uuidParam(req, 'mid')); return { deleted: true }; }));

export default router;
