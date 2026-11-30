/**
 * Staff side of Feedback and issues (EP2.5): /api/admin/enterprise-clients/:id/portal/issues... Same mount and guards as
 * the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { listIssues, setIssueStatus, addIssueNote, statusBody, noteBody } from '../../services/clientPortal/staffIssues';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const I = `${BASE}/issues`;

router.get(I, requireAdmin, withOrg(async (orgId) => ({ issues: await listIssues(orgId) })));
router.patch(`${I}/:iid`, requireAdmin, withOrg(async (orgId, req) => setIssueStatus(orgId, uuidParam(req, 'iid'), statusBody.parse(req.body).status)));
router.post(`${I}/:iid/notes`, requireAdmin, withOrg(async (orgId, req) => addIssueNote(orgId, uuidParam(req, 'iid'), req.admin?.sub ?? null, noteBody.parse(req.body))));

export default router;
