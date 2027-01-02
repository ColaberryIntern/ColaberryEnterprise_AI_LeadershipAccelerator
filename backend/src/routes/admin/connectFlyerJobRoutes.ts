import fs from 'fs';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireSection } from '../../middlewares/authMiddleware';
import { requireConnectOperator } from '../../services/synapseConnect/connectAccess';
import { correlationIdOf, logConnect, withCorrelationId } from '../../services/synapseConnect/connectLog';
import { flyerPhotoPath } from '../../config/flyerUpload';
import { FlyerJobError, adminJobView, createFlyerJob, type FlyerDeps } from '../../services/flyerJobs/flyerJobService';
import { sequelizeFlyerStore } from '../../services/flyerJobs/flyerJobStore';
import { defaultRemove, purgeFlyerPhotos } from '../../services/flyerJobs/flyerPhotoRetention';
import {
  AdminJobViewResponse, CreateJobBody, CreateJobResponse, JobListResponse, JobResponse, PickupBody,
} from '../../schemas/flyerJobSchemas';
import { sendValidated } from '../campusRoutes';
import { addFlyerOneClickRoutes, type OneClickRouteDeps } from './flyerOneClickRoutes';
import { addFlyerPickupCallRoutes, type PickupCallRouteDeps } from './flyerPickupCallRoutes';

/**
 * Flyer jobs, admin side (FJ1). Same guard chain as the rest of /api/admin/connect: requireAdmin (401/403),
 * requireSection('synapse_connect') (403), requireConnectOperator (403). Mounted inside createConnectAdminRouter, so with
 * ENABLE_SYNAPSE_CONNECT off every path is a 404.
 *
 *   GET   /api/admin/connect/flyer-jobs                         jobs with progress
 *   POST  /api/admin/connect/flyer-jobs                         { name, source_ids | slug_prefix, pickup?, stops? } -> 201, link ONCE
 *   (FJ2 and FJ4: options, one-click, :id/new-link, :id/stops and :id/flyers.pdf are in flyerOneClickRoutes.ts)
 *   (FJ3: :id/pickup-call and :id/pickup-call/test are in flyerPickupCallRoutes.ts)
 *   GET   /api/admin/connect/flyer-jobs/:id                     progress, cards, drops, the pin box
 *   PATCH /api/admin/connect/flyer-jobs/:id/pickup              { store, address, order_ref, notes }
 *   POST  /api/admin/connect/flyer-jobs/:id/mark-paid           sets paid_at once (idempotent)
 *   GET   /api/admin/connect/flyer-jobs/:id/drops/:dropId/photo the drop photo, private, never cached
 *   POST  /api/admin/connect/flyer-jobs/purge-photos            deletes photos 90 days after paid (idempotent)
 */
export const FLYER_ADMIN_BASE = '/api/admin/connect/flyer-jobs';
const idParam = z.object({ id: z.string().uuid() }).strict();
const photoParams = z.object({ id: z.string().uuid(), dropId: z.string().uuid() }).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const adminIdOf = (req: Request): string | null => (req.admin?.sub && UUID.test(req.admin.sub) ? req.admin.sub : null);
const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export interface FlyerAdminDeps extends FlyerDeps, OneClickRouteDeps, PickupCallRouteDeps {
  now?: () => Date;
  readPhoto?: (ref: string) => Promise<Buffer>;
  removePhoto?: (ref: string) => Promise<void>;
}

export function createConnectFlyerJobRouter(deps?: FlyerAdminDeps): Router {
  const router = Router();
  const d: FlyerAdminDeps = deps ?? { store: sequelizeFlyerStore };
  const guard = [withCorrelationId, requireAdmin, requireSection('synapse_connect'), requireConnectOperator];
  const fail = (res: Response, event: string, err: unknown, message: string): void => {
    logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err),
      context: { message: (err as Error)?.message?.slice(0, 200) } });
    if (!res.headersSent) res.status(500).json({ error: message });
  };
  const noStore = (res: Response): void => { res.setHeader('Cache-Control', 'private, no-store'); };

  router.get(FLYER_ADMIN_BASE, ...guard, async (_req: Request, res: Response) => {
    try {
      noStore(res);
      sendValidated(res, JobListResponse, { jobs: await d.store.listJobs(200) }, 'flyer_jobs_list');
    } catch (err) { fail(res, 'flyer_jobs_list_failed', err, 'Flyer jobs could not load. Try again.'); }
  });

  router.post(FLYER_ADMIN_BASE, ...guard, async (req: Request, res: Response) => {
    const body = CreateJobBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ error: body.error.issues.find((i) => i.path[0] === 'stops')?.message ?? 'Give a name, and source ids or a slug prefix (one of them).' }); return; }
    try {
      const pickup = body.data.pickup ?? { name: null, store: null, address: null, order_ref: null, notes: null };
      const out = await createFlyerJob({ ...body.data, pickup }, adminIdOf(req), d);
      noStore(res);
      res.status(201);
      sendValidated(res, CreateJobResponse, out, 'flyer_job_created');
      logConnect({ level: 'info', event: 'flyer_job_created', correlationId: correlationIdOf(res), outcome: 'success', context: { job_id: out.job.id, cards: out.cards } });
    } catch (err) {
      if (err instanceof FlyerJobError) { res.status(400).json({ error: err.message, error_class: err.errorClass }); return; }
      fail(res, 'flyer_job_create_failed', err, 'The job could not be created. Try again.');
    }
  });

  router.post(`${FLYER_ADMIN_BASE}/purge-photos`, ...guard, async (_req: Request, res: Response) => {
    try {
      const out = await purgeFlyerPhotos({ store: d.store, now: d.now ?? (() => new Date()), remove: d.removePhoto ?? defaultRemove }, correlationIdOf(res));
      res.json(out);
    } catch (err) { fail(res, 'flyer_photo_purge_route_failed', err, 'Photos could not be deleted. Try again.'); }
  });

  addFlyerOneClickRoutes(router, FLYER_ADMIN_BASE, d, { fail, noStore, adminIdOf });
  addFlyerPickupCallRoutes(router, FLYER_ADMIN_BASE, d, { fail, noStore });

  router.get(`${FLYER_ADMIN_BASE}/:id`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    try {
      const job = await d.store.getJob(p.data.id);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      noStore(res);
      sendValidated(res, AdminJobViewResponse, await adminJobView(job, d), 'flyer_job_view');
    } catch (err) { fail(res, 'flyer_job_view_failed', err, 'The job could not load. Try again.'); }
  });

  router.patch(`${FLYER_ADMIN_BASE}/:id/pickup`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    const body = PickupBody.safeParse(req.body);
    if (!p.success || !body.success) { res.status(400).json({ error: 'Check the pickup fields.' }); return; }
    try {
      const job = await d.store.updatePickup(p.data.id, body.data);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      sendValidated(res, JobResponse, { job }, 'flyer_job_pickup');
    } catch (err) { fail(res, 'flyer_job_pickup_failed', err, 'The pickup could not be saved. Try again.'); }
  });

  router.post(`${FLYER_ADMIN_BASE}/:id/mark-paid`, ...guard, async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid job id.' }); return; }
    try {
      const job = await d.store.markPaid(p.data.id);
      if (!job) { res.status(404).json({ error: 'That job does not exist.' }); return; }
      logConnect({ level: 'info', event: 'flyer_job_marked_paid', correlationId: correlationIdOf(res), outcome: 'success', context: { job_id: job.id, paid_at: job.paid_at } });
      sendValidated(res, JobResponse, { job }, 'flyer_job_paid');
    } catch (err) { fail(res, 'flyer_job_mark_paid_failed', err, 'The job could not be marked paid. Try again.'); }
  });

  router.get(`${FLYER_ADMIN_BASE}/:id/drops/:dropId/photo`, ...guard, async (req: Request, res: Response) => {
    const p = photoParams.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid id.' }); return; }
    try {
      const drop = await d.store.findDrop(p.data.id, p.data.dropId);
      if (!drop?.photo_ref) { res.status(404).json({ error: 'No photo for this drop.' }); return; }
      const bytes = await (d.readPhoto ?? ((ref: string) => fs.promises.readFile(flyerPhotoPath(ref))))(drop.photo_ref);
      noStore(res);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(bytes);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') { res.status(404).json({ error: 'No photo for this drop.' }); return; }
      fail(res, 'flyer_drop_photo_failed', err, 'The photo could not load.');
    }
  });

  return router;
}
