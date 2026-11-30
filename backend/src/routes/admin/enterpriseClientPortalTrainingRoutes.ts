/**
 * Staff side of AI training seats (EP3.2): /api/admin/enterprise-clients/:id/portal/training... Same mount and guards as
 * the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { staffTraining, setSeats, approveInvite, declineInvite, seatsBody } from '../../services/clientPortal/staffTraining';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const T = `${BASE}/training`;

router.get(T, requireAdmin, withOrg(async (orgId) => staffTraining(orgId)));
router.put(`${T}/seats`, requireAdmin, withOrg(async (orgId, req) => setSeats(orgId, seatsBody.parse(req.body).seats)));
router.post(`${T}/invites/:tid/approve`, requireAdmin, withOrg(async (orgId, req) => approveInvite(orgId, uuidParam(req, 'tid'), req.admin?.sub ?? null)));
router.post(`${T}/invites/:tid/decline`, requireAdmin, withOrg(async (orgId, req) => declineInvite(orgId, uuidParam(req, 'tid'), req.admin?.sub ?? null)));

export default router;
