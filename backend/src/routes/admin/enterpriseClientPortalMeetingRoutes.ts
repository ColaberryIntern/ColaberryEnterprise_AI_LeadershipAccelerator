/**
 * Staff side of client meetings (EP1.6): /api/admin/enterprise-clients/:id/portal/meetings. Same mount and
 * guards as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin). Staff see
 * every meeting, write or AI-draft the recap, and publish it; the client sees only published recaps.
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { listMeetings, saveRecap, publishRecap, draftRecap, recapSchema, draftSchema } from '../../services/clientPortal/staffMeetings';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const publishBody = z.object({ published: z.boolean() }).strict();

router.get(`${BASE}/meetings`, requireAdmin, withOrg(async (orgId) => ({ meetings: await listMeetings(orgId) })));
router.put(`${BASE}/meetings/:mid/recap`, requireAdmin, withOrg(async (orgId, req) => ({ meeting: await saveRecap(orgId, uuidParam(req, 'mid'), recapSchema.parse(req.body)) })));
router.post(`${BASE}/meetings/:mid/recap/draft`, requireAdmin, withOrg(async (orgId, req) => draftRecap(orgId, uuidParam(req, 'mid'), draftSchema.parse(req.body).notes)));
router.put(`${BASE}/meetings/:mid/recap/published`, requireAdmin, withOrg(async (orgId, req) => ({ meeting: await publishRecap(orgId, uuidParam(req, 'mid'), publishBody.parse(req.body).published) })));

export default router;
