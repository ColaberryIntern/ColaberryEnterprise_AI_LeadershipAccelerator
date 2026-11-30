/**
 * Staff side of Contract and billing (EP3.1): /api/admin/enterprise-clients/:id/portal/billing... Same mount and guards
 * as the other staff portal routers (below mgmtSectionGate, revenue section, requireAdmin).
 */
import { Router } from 'express';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { staffBilling, createContract, updateContract, createInvoice, updateInvoice, contractCreate, contractPatch, invoiceCreate, invoicePatch } from '../../services/clientPortal/staffBilling';
import { PORTAL_BASE as BASE, withOrg, uuidParam } from '../../middlewares/clientPortalStaffOrg';

const router = Router();
const B = `${BASE}/billing`;

router.get(B, requireAdmin, withOrg(async (orgId) => staffBilling(orgId)));
router.post(`${B}/contracts`, requireAdmin, withOrg(async (orgId, req) => createContract(orgId, contractCreate.parse(req.body))));
router.patch(`${B}/contracts/:cid`, requireAdmin, withOrg(async (orgId, req) => ({ contract: await updateContract(orgId, uuidParam(req, 'cid'), contractPatch.parse(req.body)) })));
router.post(`${B}/invoices`, requireAdmin, withOrg(async (orgId, req) => createInvoice(orgId, invoiceCreate.parse(req.body))));
router.patch(`${B}/invoices/:iid`, requireAdmin, withOrg(async (orgId, req) => ({ invoice: await updateInvoice(orgId, uuidParam(req, 'iid'), invoicePatch.parse(req.body)) })));

export default router;
