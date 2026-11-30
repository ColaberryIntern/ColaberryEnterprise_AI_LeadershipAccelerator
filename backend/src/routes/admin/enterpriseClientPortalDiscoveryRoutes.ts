/**
 * Staff side of Discovery questions (EP2.1): /api/admin/enterprise-clients/:id/portal/questionnaires... Same
 * mount and guards as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import {
  listQuestionnaires, createQuestionnaire, updateQuestionnaire, assignSectionByStaff,
  createQuestionnaireSchema, updateQuestionnaireSchema, assigneeBody,
} from '../../services/clientPortal/staffDiscovery';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();

router.get(`${BASE}/questionnaires`, requireAdmin, withOrg(async (orgId) => ({ questionnaires: await listQuestionnaires(orgId) })));
router.post(`${BASE}/questionnaires`, requireAdmin, withOrg(async (orgId, req) => createQuestionnaire(orgId, createQuestionnaireSchema.parse(req.body ?? {}))));
router.patch(`${BASE}/questionnaires/:qid`, requireAdmin, withOrg(async (orgId, req) => ({ questionnaire: await updateQuestionnaire(orgId, uuidParam(req, 'qid'), updateQuestionnaireSchema.parse(req.body)) })));
router.put(`${BASE}/questionnaires/sections/:sid/assignee`, requireAdmin, withOrg(async (orgId, req) => assignSectionByStaff(orgId, uuidParam(req, 'sid'), assigneeBody.parse(req.body).enrollmentId)));

export default router;
