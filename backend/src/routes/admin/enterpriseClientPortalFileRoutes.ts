/**
 * Staff side of client Files and requests (EP1.5): /api/admin/enterprise-clients/:id/portal/requests and
 * /files. Same mount and guards as enterpriseClientPortalRoutes.ts (below mgmtSectionGate, revenue section,
 * requireAdmin first, so an unauthorized caller never uploads). A shared file is internal unless staff send
 * clientVisible=true; every file and request lookup is scoped to the client's company.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { listRequests, createRequest, updateRequest, deleteRequest, createRequestSchema, updateRequestSchema } from '../../services/clientPortal/staffRequests';
import { listFiles, setFileVisibility, staffDownload, staffShare } from '../../services/clientPortal/staffFiles';
import { withPortalUpload, uploadFields, sendStoredFile } from '../clientPortalUploadHandler';
import { PORTAL_BASE as BASE, withOrg, orgFromParams, refuseKnown, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const visibilityBody = z.object({ clientVisible: z.boolean() }).strict();

// "Needed from you" requests.
router.get(`${BASE}/requests`, requireAdmin, withOrg(async (orgId) => ({ requests: await listRequests(orgId) })));
router.post(`${BASE}/requests`, requireAdmin, withOrg(async (orgId, req) => createRequest(orgId, createRequestSchema.parse(req.body))));
router.patch(`${BASE}/requests/:rid`, requireAdmin, withOrg(async (orgId, req) => ({ request: await updateRequest(orgId, uuidParam(req, 'rid'), updateRequestSchema.parse(req.body)) })));
router.delete(`${BASE}/requests/:rid`, requireAdmin, withOrg(async (orgId, req) => { await deleteRequest(orgId, uuidParam(req, 'rid')); return { deleted: true }; }));

// Files: the client's uploads and what we share.
router.get(`${BASE}/files`, requireAdmin, withOrg(async (orgId) => ({ files: await listFiles(orgId) })));
router.patch(`${BASE}/files/:fid`, requireAdmin, withOrg(async (orgId, req) => ({ file: await setFileVisibility(orgId, uuidParam(req, 'fid'), visibilityBody.parse(req.body).clientVisible) })));
router.post(`${BASE}/files`, requireAdmin, withPortalUpload(async (req, file) => {
  const orgId = await orgFromParams(req);
  const fields = uploadFields.parse(req.body || {});
  return staffShare(orgId, req.admin?.sub ?? null, file, { requestId: fields.requestId ?? null, clientVisible: fields.clientVisible === 'true' });
}));
router.get(`${BASE}/files/:fid/download`, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = await orgFromParams(req);
    await sendStoredFile(res, await staffDownload(orgId, uuidParam(req, 'fid')));
  } catch (err) {
    if (!refuseKnown(res, err)) next(err);
  }
});

export default router;
