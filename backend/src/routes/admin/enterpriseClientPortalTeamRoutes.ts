/**
 * Staff side of client Team and access (EP1.7): /api/admin/enterprise-clients/:id/portal/team... Same mount
 * and guards as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { teamOverview, setMemberRole, assignOurTeam, removeOurTeam, updateAccessRequest, roleBody, assignBody, accessUpdateBody } from '../../services/clientPortal/staffTeam';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();

router.get(`${BASE}/team`, requireAdmin, withOrg(async (orgId) => teamOverview(orgId)));
router.put(`${BASE}/team/members/:eid/role`, requireAdmin, withOrg(async (orgId, req) => setMemberRole(orgId, uuidParam(req, 'eid'), roleBody.parse(req.body).portalRole)));
router.post(`${BASE}/team/ours`, requireAdmin, withOrg(async (orgId, req) => assignOurTeam(orgId, assignBody.parse(req.body))));
router.delete(`${BASE}/team/ours/:tid`, requireAdmin, withOrg(async (orgId, req) => { await removeOurTeam(orgId, uuidParam(req, 'tid')); return { removed: true }; }));
router.patch(`${BASE}/team/access-requests/:rid`, requireAdmin, withOrg(async (orgId, req) => updateAccessRequest(orgId, uuidParam(req, 'rid'), accessUpdateBody.parse(req.body))));

export default router;
