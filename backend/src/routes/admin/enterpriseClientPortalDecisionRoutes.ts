/**
 * Staff side of the Decision log (EP2.4): /api/admin/enterprise-clients/:id/portal/decisions... Same mount and guards
 * as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { listDecisions, createDecision, setDecisionVisibility, createDecisionSchema, visibilityBody } from '../../services/clientPortal/staffDecisions';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const D = `${BASE}/decisions`;

router.get(D, requireAdmin, withOrg(async (orgId) => ({ decisions: await listDecisions(orgId) })));
router.post(D, requireAdmin, withOrg(async (orgId, req) => createDecision(orgId, req.admin?.sub ?? null, createDecisionSchema.parse(req.body))));
router.patch(`${D}/:did`, requireAdmin, withOrg(async (orgId, req) => setDecisionVisibility(orgId, uuidParam(req, 'did'), visibilityBody.parse(req.body).clientVisible)));

export default router;
