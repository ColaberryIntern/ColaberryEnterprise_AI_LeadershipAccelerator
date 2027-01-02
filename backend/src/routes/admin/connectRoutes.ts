import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import {
  LeadSourceError, activateSource, connectUrl, createSource, deactivateAll, getCurrentSource, getSource, listSources, qrSvg, qrSvgForUrl, startWalk,
  type Deps,
} from '../../services/synapseConnect/leadSourceService';
import type { FieldSourceRow } from '../../services/synapseConnect/leadSourceStore';
import { sendValidated } from '../campusRoutes';
import { createConnectContactRouter } from './connectContactRoutes';
import { createConnectCaptureRouter, type CaptureDeps } from './connectCaptureRoutes';
import { createConnectPrepareRouter } from './connectPrepareRoutes';
import { createConnectReviewRouter } from './connectReviewRoutes';
import type { ReviewStore } from '../../services/synapseConnect/reviewStore';
import type { PrepareStore } from '../../services/synapseConnect/prepareStore';
import type { ContactDeps } from '../../services/synapseConnect/contactService';
import { createConnectCardPerformanceRouter } from './connectCardPerformanceRoutes';
import type { CardPerformanceDeps } from '../../services/synapseConnect/cardPerformance';
import { createConnectFlyerJobRouter, type FlyerAdminDeps } from './connectFlyerJobRoutes';
import { createConnectSolutionPackRouter, type SolutionPackAdminDeps } from './connectSolutionPackRoutes';
import { createConnectPartnerRouter } from './connectPartnerRoutes';
import type { PartnerDeps } from '../../services/solutionPacks/partners/partnerView';
import { landingUrlOf } from '../../services/solutionPacks/packUrls';
import { sequelizePackStore } from '../../services/solutionPacks/packStore';

/**
 * Synapse Connect admin API (SC1.3). Every route: requireAdmin (401/403), requireSection('synapse_connect') (403), then
 * requireConnectOperator (403 unless the email is on SYNAPSE_CONNECT_OPERATORS). Mounted by mountSynapseConnect only
 * when ENABLE_SYNAPSE_CONNECT is on, so with the flag off every path here is a 404.
 *
 *   GET  /api/admin/connect/sources                    current source + list
 *   POST /api/admin/connect/sources                    create (201) or return the same-day source (200)
 *   POST /api/admin/connect/sources/walk               start a walk named from the area and the Central date
 *   POST /api/admin/connect/sources/deactivate-all     fall back to the printed-card default
 *   POST /api/admin/connect/sources/:id/activate       make one source active (only its creator)
 *   GET  /api/admin/connect/sources/:id/qr             the QR as SVG; it encodes only <site>/ali?s=<code>
 *   /api/admin/connect/contacts...                     SC5.4, see connectContactRoutes.ts
 *   GET /api/admin/connect/card-performance, PATCH /api/admin/connect/sources/:id/cost   see connectCardPerformanceRoutes.ts
 *   /api/admin/connect/flyer-jobs...                   FJ1, see connectFlyerJobRoutes.ts
 *   /api/admin/connect/partners...                     SP2.2, see connectPartnerRoutes.ts
 */
export const CONNECT_ADMIN_BASE = '/api/admin/connect';

const SourceView = z.object({
  id: z.string(), slug: z.string(), code: z.string(), name: z.string(), kind: z.enum(['event', 'walk', 'meeting', 'standing']),
  city: z.string().nullable(), area: z.string().nullable(), starts_on: z.string().nullable(), ends_on: z.string().nullable(),
  is_default: z.boolean(), is_active: z.boolean(), connect_url: z.string(),
}).strict();
type SourceView = z.infer<typeof SourceView>;
const ListResponse = z.object({ current: SourceView, sources: z.array(SourceView) }).strict();
const OneResponse = z.object({ source: SourceView, created: z.boolean() }).strict();
const ActivateResponse = z.object({ source: SourceView }).strict();
const OkResponse = z.object({ ok: z.literal(true), current: SourceView }).strict();

const idParam = z.object({ id: z.string().uuid() }).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function view(s: FieldSourceRow): SourceView {
  return {
    id: s.id, slug: s.slug, code: s.code, name: s.name, kind: s.kind, city: s.city, area: s.area,
    starts_on: s.starts_on, ends_on: s.ends_on, is_default: s.is_default, is_active: s.is_active, connect_url: connectUrl(s.code),
  };
}

/** The admin's id as stored in created_by (UUID), or null when the token carries none (activation then refuses). */
const adminIdOf = (req: Request): string | null => (req.admin?.sub && UUID.test(req.admin.sub) ? req.admin.sub : null);

function log(res: Response, event: string, outcome: 'success' | 'failure', context: Record<string, unknown>, errorClass?: string): void {
  logConnect({ level: outcome === 'success' ? 'info' : 'error', event, correlationId: correlationIdOf(res), outcome, errorClass, context });
}

const STATUS: Record<LeadSourceError['errorClass'], number> = {
  ValidationError: 400, NotFound: 404, NotOwner: 403, CodeSpaceExhausted: 500, NoDefaultSource: 500, SlugRace: 500,
};

function fail(res: Response, event: string, err: unknown): void {
  if (err instanceof LeadSourceError) {
    const status = STATUS[err.errorClass];
    if (status >= 500) log(res, event, 'failure', { message: err.message }, err.errorClass);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong. Try again.' : err.message, error_class: err.errorClass });
    return;
  }
  log(res, event, 'failure', { message: (err as Error)?.message?.slice(0, 200) }, (err as Error)?.name || 'UnknownError');
  res.status(500).json({ error: 'Something went wrong. Try again.' });
}

export function createConnectAdminRouter(deps?: Deps, contactDeps?: ContactDeps, captureDeps?: CaptureDeps, prepareStore?: PrepareStore, reviewStore?: ReviewStore,
  performanceDeps?: CardPerformanceDeps, packDeps?: SolutionPackAdminDeps, flyerDeps?: FlyerAdminDeps, partnerDeps?: PartnerDeps): Router {
  const packStore = packDeps?.packs?.store;
  const router = Router();
  // SC5.4: the contacts API, same guards, same flag-gated mount.
  router.use(createConnectContactRouter(contactDeps));
  // SC5.5: photo / voice upload and today's counts.
  router.use(createConnectCaptureRouter(captureDeps));
  // SC6.2a: queue Prepare and read its state; the SynapseConnectPrepare cron does the work.
  router.use(createConnectPrepareRouter(prepareStore));
  // SC6.3: the review screen (read, edit, approve). Sending is SC6.4.
  router.use(createConnectReviewRouter(reviewStore));
  // Card performance: the report and the per-source cost the ROI needs.
  router.use(createConnectCardPerformanceRouter(performanceDeps));
  // SP1.1/SP1.4: Solution Packs (record, codes, flyer, demo-knowledge purge), same guards.
  // Codes come from the same source store as the rest of this router unless the caller names another.
  router.use(createConnectSolutionPackRouter({ ...(deps?.store ? { sources: deps.store } : {}), ...packDeps }));
  // FJ1: flyer jobs (create, progress, drops, pins, photos, mark paid).
  router.use(createConnectFlyerJobRouter(flyerDeps));
  // SP2.2: Solution Pack referral partners (codes, QR, customers, commission approve / paid), same guards.
  router.use(createConnectPartnerRouter(partnerDeps));
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];

  router.get(`${CONNECT_ADMIN_BASE}/sources`, ...guard, async (req: Request, res: Response) => {
    try {
      const [current, sources] = await Promise.all([getCurrentSource(adminIdOf(req), deps), listSources(deps)]);
      sendValidated(res, ListResponse, { current: view(current), sources: sources.map(view) }, 'synapse_connect_sources_list');
    } catch (err) { fail(res, 'synapse_connect_sources_list_failed', err); }
  });

  router.post(`${CONNECT_ADMIN_BASE}/sources`, ...guard, async (req: Request, res: Response) => {
    try {
      const { source, created } = await createSource(req.body, adminIdOf(req), deps);
      if (created) log(res, 'synapse_connect_source_created', 'success', { source_id: source.id, kind: source.kind });
      res.status(created ? 201 : 200);
      sendValidated(res, OneResponse, { source: view(source), created }, 'synapse_connect_source_create');
    } catch (err) { fail(res, 'synapse_connect_source_create_failed', err); }
  });

  router.post(`${CONNECT_ADMIN_BASE}/sources/walk`, ...guard, async (req: Request, res: Response) => {
    try {
      const { source, created } = await startWalk(req.body, adminIdOf(req), deps);
      if (created) log(res, 'synapse_connect_source_created', 'success', { source_id: source.id, kind: 'walk' });
      res.status(created ? 201 : 200);
      sendValidated(res, OneResponse, { source: view(source), created }, 'synapse_connect_walk_start');
    } catch (err) { fail(res, 'synapse_connect_walk_start_failed', err); }
  });

  router.post(`${CONNECT_ADMIN_BASE}/sources/deactivate-all`, ...guard, async (req: Request, res: Response) => {
    const adminId = adminIdOf(req);
    if (!adminId) { res.status(403).json({ error: 'This sign-in has no admin id.' }); return; }
    try {
      await deactivateAll(adminId, deps);
      sendValidated(res, OkResponse, { ok: true, current: view(await getCurrentSource(adminId, deps)) }, 'synapse_connect_deactivate_all');
    } catch (err) { fail(res, 'synapse_connect_deactivate_all_failed', err); }
  });

  router.post(`${CONNECT_ADMIN_BASE}/sources/:id/activate`, ...guard, async (req: Request, res: Response) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: 'Invalid source id.' }); return; }
    const adminId = adminIdOf(req);
    if (!adminId) { res.status(403).json({ error: 'This sign-in has no admin id.' }); return; }
    try {
      const source = await activateSource(params.data.id, adminId, deps);
      log(res, 'synapse_connect_source_activated', 'success', { source_id: source.id });
      sendValidated(res, ActivateResponse, { source: view(source) }, 'synapse_connect_source_activate');
    } catch (err) { fail(res, 'synapse_connect_source_activate_failed', err); }
  });

  router.get(`${CONNECT_ADMIN_BASE}/sources/:id/qr`, ...guard, async (req: Request, res: Response) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) { res.status(400).json({ error: 'Invalid source id.' }); return; }
    try {
      const source = await getSource(params.data.id, deps);
      // SP1.3: a code with a Solution Pack encodes the pack's try-it page directly; any other code, the card.
      const svg = source.solution_pack_id ? await qrSvgForUrl(await landingUrlOf(source, packStore ?? sequelizePackStore)) : await qrSvg(source.code);
      res.set('Cache-Control', 'private, no-store').type('image/svg+xml').send(svg);
    } catch (err) { fail(res, 'synapse_connect_qr_failed', err); }
  });

  return router;
}
