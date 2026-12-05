/**
 * Staff side of a Guide client's team builds (EV1.3): /api/admin/enterprise-clients/:id/portal/builds. Same mount and
 * guards as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { staffTeamBuilds, upsertTeamBuild, teamBuildBody } from '../../services/clientPortal/staffTeamBuilds';
import { PORTAL_BASE as BASE, withOrg } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const T = `${BASE}/builds`;

router.get(T, requireAdmin, withOrg(async (orgId) => staffTeamBuilds(orgId)));
router.put(T, requireAdmin, withOrg(async (orgId, req) => upsertTeamBuild(orgId, teamBuildBody.parse(req.body))));

export default router;
