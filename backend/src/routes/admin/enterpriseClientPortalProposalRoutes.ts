/**
 * Staff side of the Proposal room (EP2.2): /api/admin/enterprise-clients/:id/portal/proposals... Same mount and
 * guards as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin). Publishing a
 * version here does NOT need Ali: only the existing proposal send and signed routes keep requireAli.
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import {
  listProposals, createProposal, setProposalVisibility, replyToComment, addInternalNote,
  createProposalSchema, visibilityBody, replyBody, noteBody,
} from '../../services/clientPortal/staffProposals';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const P = `${BASE}/proposals`;

router.get(P, requireAdmin, withOrg(async (orgId) => listProposals(orgId)));
router.post(P, requireAdmin, withOrg(async (orgId, req) => createProposal(orgId, req.admin?.sub ?? null, createProposalSchema.parse(req.body))));
router.patch(`${P}/:pid`, requireAdmin, withOrg(async (orgId, req) => setProposalVisibility(orgId, uuidParam(req, 'pid'), visibilityBody.parse(req.body).clientVisible)));
router.post(`${P}/:pid/replies`, requireAdmin, withOrg(async (orgId, req) => replyToComment(orgId, uuidParam(req, 'pid'), req.admin?.sub ?? null, replyBody.parse(req.body))));
router.post(`${P}/:pid/notes`, requireAdmin, withOrg(async (orgId, req) => addInternalNote(orgId, uuidParam(req, 'pid'), req.admin?.sub ?? null, noteBody.parse(req.body))));

export default router;
