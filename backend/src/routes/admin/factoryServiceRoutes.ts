import { Router, Request, Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { lookupGovContractsContainer } from '../../scripts/lib/factoryDemoContainer';
// Lazy-loads its model inside each function, so this import never inits the ORM.
import {
  createServiceOffering, updateServiceOffering, retireServiceOffering, markGrowthServiceOffering, listServiceOfferings,
  ServiceOfferingNotFoundError, ServicePricingError,
} from '../../services/factory/serviceCatalog';
import { serviceIdParam, serviceCreateBody, serviceUpdateBody, serviceStatusQuery } from './factoryKit/factoryServiceSchemas';
import { logFail, actorIdentity } from './factoryKit/factoryRouteKit';

/**
 * factoryServiceRoutes - CRUD for Colaberry's service catalog (/api/admin/factory/services*). Split out of
 * factoryRoutes.ts unchanged in Marketplace Intake MK1.1 (CC-20261206-ab28), then given the five nullable pricing
 * fields (priceMin, priceMax, priceUnit, typicalWeeks, demoUrl), plus deposit in C0.7. factoryRoutes mounts this router with router.use, so
 * every URL, guard (requireSection('program')) and response is the same as before the split.
 * Pricing failures (min > max, bad unit, weeks out of range, non-http demo link) are 400, never 500.
 */
const router = Router();

// ── Service catalog (Colaberry's own offerings) ──────────────────────────────
// Program-gated + tenant-scoped (fail closed 503 when the gov container is unresolvable). The catalog is the store
// the deterministic opportunity→services matcher (separate, advisory) will later read; nothing here feeds a gate.
// Request schemas (including the MK1.1 pricing fields) live in factoryServiceSchemas.ts.

/** GET /api/admin/factory/services?status=active|all — list the tenant's service offerings. */
router.get('/api/admin/factory/services', requireSection('program'), async (req: Request, res: Response) => {
  const q = serviceStatusQuery.safeParse(req.query ?? {});
  if (!q.success) { res.status(400).json({ error: 'Invalid status filter.' }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_services_list_scope', new Error('gov container not resolvable'), {}); res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
  try {
    const services = await listServiceOfferings({ tenantId: container.tenant.id, status: q.data.status });
    res.json({ services });
  } catch (err: any) {
    logFail('factory_services_list_failed', err, {});
    res.status(500).json({ error: 'Could not load the service catalog.' });
  }
});

/** POST /api/admin/factory/services — add a service offering (tenant/org/createdBy from scope + token, not the body). */
router.post('/api/admin/factory/services', requireSection('program'), async (req: Request, res: Response) => {
  const b = serviceCreateBody.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Invalid service body.', issues: b.error.issues }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_services_create_scope', new Error('gov container not resolvable'), {}); res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
  try {
    const service = await createServiceOffering({
      tenantId: container.tenant.id, organizationId: container.org.id, createdBy: actorIdentity(req),
      name: b.data.name, description: b.data.description ?? null, category: b.data.category ?? null,
      keywords: b.data.keywords, naicsCodes: b.data.naicsCodes, pscCodes: b.data.pscCodes,
      pastPerformance: b.data.pastPerformance ?? null, owner: b.data.owner ?? null,
      status: b.data.status,
      // Listed one by one rather than spread, so a new field in the Zod body is not silently accepted here
      // before the service layer knows about it. The cost is that a new field must be added HERE TOO: `deposit`
      // was dropped on create and kept on patch (which spreads b.data) until C0.7 noticed the asymmetry.
      priceMin: b.data.priceMin, priceMax: b.data.priceMax, priceUnit: b.data.priceUnit,
      typicalWeeks: b.data.typicalWeeks, demoUrl: b.data.demoUrl, deposit: b.data.deposit,
    });
    res.status(201).json({ service });
  } catch (err: any) {
    if (err instanceof ServicePricingError) { res.status(400).json({ error: err.message }); return; }
    logFail('factory_services_create_failed', err, {});
    res.status(500).json({ error: 'Could not add the service.' });
  }
});

/** PATCH /api/admin/factory/services/:id — edit a service offering. */
router.patch('/api/admin/factory/services/:id', requireSection('program'), async (req: Request, res: Response) => {
  const p = serviceIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid service id.' }); return; }
  const b = serviceUpdateBody.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Invalid service body.', issues: b.error.issues }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_services_update_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
  try {
    const service = await updateServiceOffering({ tenantId: container.tenant.id, id: p.data.id, patch: b.data });
    res.json({ service });
  } catch (err: any) {
    if (err instanceof ServiceOfferingNotFoundError) { res.status(404).json({ error: 'That service was not found in this workspace.' }); return; }
    if (err instanceof ServicePricingError) { res.status(400).json({ error: err.message }); return; }
    logFail('factory_services_update_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not update the service.' });
  }
});

/** POST /api/admin/factory/services/:id/retire — soft-retire (status flip; idempotent). */
router.post('/api/admin/factory/services/:id/retire', requireSection('program'), async (req: Request, res: Response) => {
  const p = serviceIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid service id.' }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_services_retire_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
  try {
    const service = await retireServiceOffering({ tenantId: container.tenant.id, id: p.data.id });
    res.json({ service });
  } catch (err: any) {
    if (err instanceof ServiceOfferingNotFoundError) { res.status(404).json({ error: 'That service was not found in this workspace.' }); return; }
    logFail('factory_services_retire_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not retire the service.' });
  }
});

/** POST /api/admin/factory/services/:id/growth — flip an existing service to 'growth' (in development; excluded from
 *  fit matching, kept in reporting). Idempotent. */
router.post('/api/admin/factory/services/:id/growth', requireSection('program'), async (req: Request, res: Response) => {
  const p = serviceIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid service id.' }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_services_growth_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: 'The government contracts workspace is not configured.' }); return; }
  try {
    const service = await markGrowthServiceOffering({ tenantId: container.tenant.id, id: p.data.id });
    res.json({ service });
  } catch (err: any) {
    if (err instanceof ServiceOfferingNotFoundError) { res.status(404).json({ error: 'That service was not found in this workspace.' }); return; }
    logFail('factory_services_growth_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not mark the service as growth.' });
  }
});

export default router;
