import { Router, Request, Response } from 'express';
import { requireSection } from '../../middlewares/authMiddleware';
import { lookupGovContractsContainer } from '../../scripts/lib/factoryDemoContainer';
// Lazy-loads its models inside each function, so this import never inits the ORM.
import {
  createOffer, updateOffer, listOffers, getOffer, listOfferLinks,
  activateOffer, retireOffer, draftOffer, setOfferCapabilities,
  CommercialOfferNotFoundError, CommercialOfferSlugTakenError, ServicePricingError,
} from '../../services/offerCatalog/commercialOfferCatalog';
import {
  offerIdParam, offerCreateBody, offerUpdateBody, offerStatusQuery, offerCapabilitiesBody,
} from './offerKit/commercialOfferSchemas';
import { logFail, actorIdentity } from './factoryKit/factoryRouteKit';

/**
 * commercialOfferRoutes — the admin surface for what Colaberry sells (/api/admin/factory/offers*).
 *
 * ITS OWN ROUTER, mounted in adminRoutes.ts rather than as more handlers in factoryRoutes.ts, which is past
 * this repo's 500-line ceiling — the same reason caseStudyServiceLinkRoutes and serviceEvidenceSummaryRoutes
 * are mounted there. The URLs still live under /api/admin/factory/, beside the capability catalog's, so
 * mgmtSectionPaths' existing `['/api/admin/factory', 'program']` prefix row already classifies them, and
 * every route also carries `requireSection('program')` itself plus the gov container for tenant scope,
 * failing CLOSED with 503
 * when that scope cannot be resolved. Tenant, org and the acting person come from the session and the
 * resolved container, NEVER from the request body — a body-supplied tenant is how one workspace edits
 * another's price list.
 *
 * WHY THIS EXISTS AT ALL: until now no screen could enter a commercial price. The offers table was created
 * empty and nothing could fill it, so every agreed figure lived in a local HTML page and nothing could quote
 * from it. This is the screen that ends that, and it is the only way a price enters the system: this repo is
 * public, so no real price may appear in code, seeds or tests.
 *
 * Failure mapping: malformed body or params 400; a pricing rule 400 (never 500); an offer in another
 * workspace 404; a slug already taken 409; unresolvable scope 503.
 */
const router = Router();

const SCOPE_ERROR = 'The government contracts workspace is not configured.';

/** GET /api/admin/factory/offers?status=draft|active|retired|all — list the tenant's offers with their links. */
router.get('/api/admin/factory/offers', requireSection('program'), async (req: Request, res: Response) => {
  const q = offerStatusQuery.safeParse(req.query ?? {});
  if (!q.success) { res.status(400).json({ error: 'Invalid status filter.' }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_offers_list_scope', new Error('gov container not resolvable'), {}); res.status(503).json({ error: SCOPE_ERROR }); return; }
  try {
    // Links come back in the same response rather than one request per offer: the screen renders the whole
    // mapping at once, and N+1 requests for a list of twenty offers is twenty round trips for one table.
    const [offers, links] = await Promise.all([
      listOffers({ tenantId: container.tenant.id, status: q.data.status }),
      listOfferLinks({ tenantId: container.tenant.id }),
    ]);
    res.json({ offers, links });
  } catch (err: any) {
    logFail('factory_offers_list_failed', err, {});
    res.status(500).json({ error: 'Could not load the offer catalog.' });
  }
});

/** GET /api/admin/factory/offers/:id — one offer with its capability links. */
router.get('/api/admin/factory/offers/:id', requireSection('program'), async (req: Request, res: Response) => {
  const p = offerIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid offer id.' }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_offers_get_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: SCOPE_ERROR }); return; }
  try {
    const offer = await getOffer({ tenantId: container.tenant.id, id: p.data.id });
    if (!offer) { res.status(404).json({ error: 'That offer was not found in this workspace.' }); return; }
    res.json({ offer });
  } catch (err: any) {
    logFail('factory_offers_get_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not load the offer.' });
  }
});

/** POST /api/admin/factory/offers — add an offer. Always created `draft`; publishing is a separate call. */
router.post('/api/admin/factory/offers', requireSection('program'), async (req: Request, res: Response) => {
  const b = offerCreateBody.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Invalid offer body.', issues: b.error.issues }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_offers_create_scope', new Error('gov container not resolvable'), {}); res.status(503).json({ error: SCOPE_ERROR }); return; }
  try {
    const offer = await createOffer({
      tenantId: container.tenant.id, createdBy: actorIdentity(req),
      // Listed one by one rather than spread, for the reason factoryServiceRoutes records: a new field in
      // the Zod body must not be silently accepted before the service layer knows about it. The cost is that
      // a new field has to be added HERE TOO — `deposit` was dropped on create and kept on patch for weeks
      // because create enumerated and patch spread. So this file enumerates in BOTH.
      name: b.data.name, slug: b.data.slug ?? null, summary: b.data.summary ?? null,
      kind: b.data.kind, notes: b.data.notes ?? null,
      priceMonthly: b.data.priceMonthly, priceOnce: b.data.priceOnce, deposit: b.data.deposit,
      priceUnit: b.data.priceUnit, termMonths: b.data.termMonths,
      deliveryHoursMonthly: b.data.deliveryHoursMonthly, ladderRank: b.data.ladderRank,
      claimKey: b.data.claimKey ?? null,
    });
    res.status(201).json({ offer });
  } catch (err: any) {
    if (err instanceof CommercialOfferSlugTakenError) { res.status(409).json({ error: err.message }); return; }
    if (err instanceof ServicePricingError) { res.status(400).json({ error: err.message }); return; }
    logFail('factory_offers_create_failed', err, {});
    res.status(500).json({ error: 'Could not add the offer.' });
  }
});

/** PATCH /api/admin/factory/offers/:id — edit an offer. A rejected patch writes nothing. */
router.patch('/api/admin/factory/offers/:id', requireSection('program'), async (req: Request, res: Response) => {
  const p = offerIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid offer id.' }); return; }
  const b = offerUpdateBody.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Invalid offer body.', issues: b.error.issues }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_offers_update_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: SCOPE_ERROR }); return; }
  try {
    // Enumerated, not spread: see the note on create. The two must stay symmetrical or a field reachable
    // through one call silently vanishes through the other.
    const offer = await updateOffer({
      tenantId: container.tenant.id, id: p.data.id,
      patch: {
        name: b.data.name, slug: b.data.slug, summary: b.data.summary,
        kind: b.data.kind, notes: b.data.notes,
        priceMonthly: b.data.priceMonthly, priceOnce: b.data.priceOnce, deposit: b.data.deposit,
        priceUnit: b.data.priceUnit, termMonths: b.data.termMonths,
        deliveryHoursMonthly: b.data.deliveryHoursMonthly, ladderRank: b.data.ladderRank,
        claimKey: b.data.claimKey,
      },
    });
    res.json({ offer });
  } catch (err: any) {
    if (err instanceof CommercialOfferNotFoundError) { res.status(404).json({ error: 'That offer was not found in this workspace.' }); return; }
    if (err instanceof CommercialOfferSlugTakenError) { res.status(409).json({ error: err.message }); return; }
    if (err instanceof ServicePricingError) { res.status(400).json({ error: err.message }); return; }
    logFail('factory_offers_update_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not update the offer.' });
  }
});

/** The three status flips share everything but the verb, so they share a handler factory. */
function statusRoute(
  path: string,
  event: string,
  apply: (input: { tenantId: string; id: string }) => Promise<any>,
  failure: string,
): void {
  router.post(path, requireSection('program'), async (req: Request, res: Response) => {
    const p = offerIdParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid offer id.' }); return; }
    const container = await lookupGovContractsContainer();
    if (!container) { logFail(`${event}_scope`, new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: SCOPE_ERROR }); return; }
    try {
      const offer = await apply({ tenantId: container.tenant.id, id: p.data.id });
      res.json({ offer });
    } catch (err: any) {
      if (err instanceof CommercialOfferNotFoundError) { res.status(404).json({ error: 'That offer was not found in this workspace.' }); return; }
      logFail(`${event}_failed`, err, { id: p.data.id });
      res.status(500).json({ error: failure });
    }
  });
}

/** POST .../activate — publish a draft. Idempotent. */
statusRoute('/api/admin/factory/offers/:id/activate', 'factory_offers_activate', activateOffer, 'Could not publish the offer.');
/** POST .../retire — soft-retire. Idempotent, never a delete, so an old quote still resolves. */
statusRoute('/api/admin/factory/offers/:id/retire', 'factory_offers_retire', retireOffer, 'Could not retire the offer.');
/** POST .../draft — pull a published offer back to draft. Idempotent. */
statusRoute('/api/admin/factory/offers/:id/draft', 'factory_offers_draft', draftOffer, 'Could not move the offer back to draft.');

/**
 * PUT /api/admin/factory/offers/:id/capabilities — set which capabilities this offer delivers.
 *
 * PUT rather than POST because the body is the whole set, not an addition: sending it twice leaves the same
 * end state. Ticking a capability here IS a person's decision, so each link is stored `confirmed` with that
 * person recorded; unticking marks the link `rejected` rather than deleting it, so a judgment already made is
 * on the record.
 */
router.put('/api/admin/factory/offers/:id/capabilities', requireSection('program'), async (req: Request, res: Response) => {
  const p = offerIdParam.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid offer id.' }); return; }
  const b = offerCapabilitiesBody.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: 'Invalid capability list.', issues: b.error.issues }); return; }
  const container = await lookupGovContractsContainer();
  if (!container) { logFail('factory_offers_links_scope', new Error('gov container not resolvable'), { id: p.data.id }); res.status(503).json({ error: SCOPE_ERROR }); return; }
  try {
    const links = await setOfferCapabilities({
      tenantId: container.tenant.id, id: p.data.id,
      serviceOfferingIds: b.data.serviceOfferingIds,
      decidedBy: actorIdentity(req),
      rationale: b.data.rationale,
    });
    res.json({ links });
  } catch (err: any) {
    if (err instanceof CommercialOfferNotFoundError) { res.status(404).json({ error: 'That offer was not found in this workspace.' }); return; }
    logFail('factory_offers_links_failed', err, { id: p.data.id });
    res.status(500).json({ error: 'Could not save which capabilities this offer delivers.' });
  }
});

export default router;
