import fs from 'fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { captureUploadErrorStatus } from '../config/connectUpload';
import { flyerPhotoPath, flyerTempPaths, flyerUpload, storeFlyerPhoto } from '../config/flyerUpload';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import {
  dropReply, jobForToken, progressOf, recordFlyerDrop, taskerView, type DropInput, type FlyerDeps,
} from '../services/flyerJobs/flyerJobService';
import { alertWhenResolved, type AlertDeps } from '../services/flyerJobs/flyerReadyAlert';
import { sequelizeFlyerStore } from '../services/flyerJobs/flyerJobStore';
import type { JobRow } from '../services/flyerJobs/flyerJobTypes';
import { DropReplyResponse, PlacedDropBody, SkipBody, TaskerViewResponse } from '../schemas/flyerJobSchemas';
import { sendValidated } from './campusRoutes';

/**
 * The tasker's side of a flyer job (FJ1). No login: the link token IS the credential, so every route starts by hashing
 * it and looking the job up. A malformed or unknown token, or a card that is not in the job, is a bare 404 with no
 * detail (nothing tells a guesser whether a token was close).
 *
 *   GET  /api/flyer/:token                         the job: name, pickup, progress, cards
 *   POST /api/flyer/:token/cards/:cardId/drop      multipart: photo + lat, lng, accuracy_m, place_type
 *   POST /api/flyer/:token/cards/:cardId/skip      { reason? }: the place refused, or the tasker skipped it
 *
 * Mounted inside createAliPublicRouter, so ENABLE_SYNAPSE_CONNECT governs it (off: 404). Limits: reads 120 a minute per
 * IP (the card's read limit); drops and skips 60 per 15 minutes per IP plus token, and 200 an hour per IP.
 *
 * Failure-first: bad input 400; no photo 400; not a photo 415; over 8 MB 413; job paid 409; anything else 500 with a
 * plain message and the error class logged. A drop repeated for a card that already counts answers 200 with the first
 * drop and deletes the new upload. Temp files are removed in every case. No retry here: the phone keeps the form filled,
 * and Save again is idempotent.
 */
export const FLYER_PUBLIC_BASE = '/api/flyer';
export const FLYER_READS_PER_MINUTE = 120;
export const FLYER_DROPS_PER_WINDOW = 60;
export const FLYER_DROP_WINDOW_MS = 15 * 60 * 1000;
export const FLYER_DROPS_PER_IP_HOUR = 200;

export interface FlyerPublicDeps extends FlyerDeps {
  storePhoto: (tempPath: string) => Promise<string>;
  removePhoto: (ref: string) => Promise<void>;
  /** FJ2: tells Ali once when every card is resolved. */
  alert?: AlertDeps;
}
export const defaultFlyerPublicDeps = (): FlyerPublicDeps => ({
  store: sequelizeFlyerStore,
  storePhoto: (p) => storeFlyerPhoto(p),
  removePhoto: (ref) => fs.promises.rm(flyerPhotoPath(ref), { force: true }),
});

const NOT_FOUND = { error: 'Not found' };
const TOO_MANY = { error: 'Too many tries. Wait a few minutes and try again.' };
const cardParam = z.string().uuid();
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const tokenKey = (req: Request): string => String(req.params.token ?? '').slice(0, 64);
const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';
const privateHeaders = (res: Response): void => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
};

/** Resolves the job from the token (404 with no detail when unknown, or when the card id is malformed). */
function knownJobFor(deps: FlyerPublicDeps) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    privateHeaders(res);
    try {
      const job = await jobForToken(req.params.token, deps);
      if (!job || (req.params.cardId !== undefined && !cardParam.safeParse(req.params.cardId).success)) { res.status(404).json(NOT_FOUND); return; }
      res.locals.flyerJob = job;
      next();
    } catch (err) {
      logConnect({ level: 'error', event: 'flyer_job_lookup_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err) });
      res.status(500).json({ error: 'The job did not load. Try again.' });
    }
  };
}

/** Record one drop or skip and answer it. 'stored' means the new row keeps the uploaded photo. */
async function record(req: Request, res: Response, input: DropInput, deps: FlyerPublicDeps): Promise<'stored' | 'not_stored'> {
  const cid = correlationIdOf(res);
  const job = res.locals.flyerJob as JobRow;
  const result = await recordFlyerDrop(job, String(req.params.cardId), input, cid, deps);
  if (result.kind === 'no_card') { res.status(404).json(NOT_FOUND); return 'not_stored'; }
  if (result.kind === 'paid') { res.status(409).json({ error: 'This job is closed.' }); return 'not_stored'; }
  const [cards, drops] = await Promise.all([deps.store.cards(job.id), deps.store.drops(job.id)]);
  const progress = progressOf(cards, drops);
  res.status(result.created ? 201 : 200);
  sendValidated(res, DropReplyResponse, dropReply(result.drop, result.created, progress), 'flyer_job_drop');
  // After the answer, never awaited: the tasker does not wait for an email. It never throws and sends at most once per job.
  void alertWhenResolved(job, progress, cid, deps.alert);
  logConnect({ level: 'info', event: 'flyer_drop_recorded', correlationId: cid, outcome: result.drop.outcome === 'rejected' ? 'partial' : 'success',
    context: { job_id: job.id, card_id: result.drop.card_id, outcome: result.drop.outcome, reason: result.drop.reject_reason, created: result.created } });
  return result.created ? 'stored' : 'not_stored';
}

export function createFlyerPublicRouter(deps: FlyerPublicDeps = defaultFlyerPublicDeps()): Router {
  const router = Router();
  const readLimiter = rateLimit({ windowMs: 60 * 1000, max: FLYER_READS_PER_MINUTE, standardHeaders: true, legacyHeaders: false, message: TOO_MANY });
  const dropLimiter = rateLimit({ windowMs: FLYER_DROP_WINDOW_MS, max: FLYER_DROPS_PER_WINDOW, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `flyer-drop:${ip(req)}:${tokenKey(req)}`, message: TOO_MANY });
  const ipCeiling = rateLimit({ windowMs: 60 * 60 * 1000, max: FLYER_DROPS_PER_IP_HOUR, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `flyer-drop-ip:${ip(req)}`, message: TOO_MANY });

  const knownJob = knownJobFor(deps);
  const removeTemps = (req: Request) => Promise.all(flyerTempPaths(req).map((p) => fs.promises.rm(p, { force: true })));
  const upload = (req: Request, res: Response, next: NextFunction) => flyerUpload.single('photo')(req, res, (err?: unknown) => {
    if (!err) return next();
    void removeTemps(req).then(() => {
      const status = captureUploadErrorStatus(err) ?? 400;
      res.status(status).json({ error: status === 413 ? 'That photo is over 8 MB.' : 'Send one photo of the posted flyer.' });
    });
  });

  router.get(`${FLYER_PUBLIC_BASE}/:token`, readLimiter, withCorrelationId, knownJob, async (_req: Request, res: Response) => {
    try {
      sendValidated(res, TaskerViewResponse, await taskerView(res.locals.flyerJob as JobRow, deps), 'flyer_job_tasker_view');
    } catch (err) {
      logConnect({ level: 'error', event: 'flyer_job_view_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err),
        context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'The job did not load. Try again.' });
    }
  });

  router.post(`${FLYER_PUBLIC_BASE}/:token/cards/:cardId/drop`, dropLimiter, ipCeiling, withCorrelationId, knownJob, upload, async (req: Request, res: Response) => {
    let ref: string | null = null;
    try {
      const body = PlacedDropBody.safeParse(req.body ?? {});
      if (!req.file) res.status(400).json({ error: 'Add a photo of the posted flyer.' });
      else if (!body.success) res.status(400).json({ error: 'Tap "I\'m here" and pick the type of place.' });
      else {
        ref = await deps.storePhoto(req.file.path);
        const kept = await record(req, res, { kind: 'placed', ...body.data, accuracy_m: body.data.accuracy_m ?? null, photo_ref: ref }, deps);
        if (kept === 'stored') ref = null;
      }
    } catch (err) {
      const status = captureUploadErrorStatus(err);
      if (status) res.status(status).json({ error: 'That is not a photo we can read.' });
      else {
        logConnect({ level: 'error', event: 'flyer_drop_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err),
          context: { message: (err as Error)?.message?.slice(0, 200) } });
        if (!res.headersSent) res.status(500).json({ error: 'That drop did not save. Tap Save again.' });
      }
    }
    if (ref) {
      await deps.removePhoto(ref).catch((err: unknown) => logConnect({ level: 'warn', event: 'flyer_drop_photo_cleanup_failed', correlationId: correlationIdOf(res),
        outcome: 'failure', errorClass: 'PhotoDeleteFailed', context: { message: (err as Error)?.message?.slice(0, 200) } }));
    }
    await removeTemps(req);
  });

  router.post(`${FLYER_PUBLIC_BASE}/:token/cards/:cardId/skip`, dropLimiter, ipCeiling, withCorrelationId, knownJob, async (req: Request, res: Response) => {
    const body = SkipBody.safeParse(req.body ?? {});
    if (!body.success) { res.status(400).json({ error: 'Keep the reason under 200 characters.' }); return; }
    try {
      await record(req, res, { kind: 'skipped', reason: body.data.reason || null }, deps);
    } catch (err) {
      logConnect({ level: 'error', event: 'flyer_skip_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: failClass(err),
        context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'That did not save. Try again.' });
    }
  });

  return router;
}
