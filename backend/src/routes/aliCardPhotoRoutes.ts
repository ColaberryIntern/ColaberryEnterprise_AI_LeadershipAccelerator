import fs from 'fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import {
  captureUploadErrorStatus, connectTempPaths, connectUpload, storeCapture, type StoredCapture,
} from '../config/connectUpload';
import { extractCard, type CardExtraction } from '../services/synapseConnect/cardExtractor';
import { getSession } from '../services/synapseConnect/connectSessionService';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { sendValidated } from './campusRoutes';

/**
 * POST /api/ali/session/:id/card-photo (SC5.5a): on Ali's public card, the visitor photographs their OWN business card
 * instead of typing. The photo goes through the same upload config as Ali's captures (content sniffed, 25 MB cap, photo
 * re-encoded without metadata) and cardExtractor (the daily cap and spend check are inside it). The answer is only the
 * fields the Exchange sheet shows (name, company, email), each with a "check this" flag, for the visitor to edit; they then
 * tap Exchange (POST .../exchange), which alone creates the lead.
 *
 * Nothing is kept: the stored photo is deleted as soon as it has been read, whether the visitor goes on to Exchange or
 * leaves (stricter than the plan's "not kept unless they exchange": the exchange has no use for the photo). No contact
 * row, no lead, no file remains from this route. No phone is returned (Exchange collects no phone without consent), and
 * no title (the sheet has no title field, and a value the visitor cannot see or edit is never sent on their behalf).
 *
 * Mounted inside createAliPublicRouter, so the Synapse Connect flag governs it (off: 404). Limits, keyed like Exchange:
 * 5 photos per 15 minutes per IP plus session, and 20 an hour per IP across sessions. The session is checked BEFORE the
 * upload is read, so an unknown session costs no upload or model call.
 *
 * Failure-first: unknown session 404; no file, or more than one, 400; not a photo 415; over 25 MB 413; over a limit 429;
 * the daily cap reached, spend unknown, or the card unreadable: 200 with empty fields and `read: false` (the visitor
 * types instead; no retry here, they may photograph again within the limit); anything else 500 with a plain message and
 * the error class logged. Temp and stored files are removed before the reply in every case.
 */
export const CARD_PHOTO_PER_SESSION = 5;
export const CARD_PHOTO_SESSION_WINDOW_MS = 15 * 60 * 1000;
export const CARD_PHOTO_PER_IP_HOUR = 20;

export interface CardPhotoDeps {
  sessionExists: (id: string) => Promise<boolean>;
  store: (tempPath: string) => Promise<StoredCapture>;
  extract: (photoPath: string, cid: string) => Promise<CardExtraction>;
}
export const defaultCardPhotoDeps: CardPhotoDeps = {
  sessionExists: async (id) => Boolean(await getSession(id)),
  store: (p) => storeCapture(p),
  extract: (p, cid) => extractCard(p, cid),
};

const TOO_MANY = { error: 'Too many photos. Please type your details, or try again in a few minutes.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();

const PUBLIC_FIELDS = ['name', 'company', 'email'] as const;
const PublicField = z.object({ value: z.string().nullable(), check: z.boolean() }).strict();
const CardPhotoResponse = z.object({
  read: z.boolean(),
  fields: z.object({ name: PublicField, company: PublicField, email: PublicField }).strict(),
}).strict();
type CardPhotoBody = z.infer<typeof CardPhotoResponse>;

/** Only the fields the Exchange sheet shows; nothing about confidence numbers, cost or why the read failed. Pure. */
export function publicFields(x: CardExtraction): CardPhotoBody {
  const fields = Object.fromEntries(PUBLIC_FIELDS.map((k) => {
    const f = x.fields[k];
    return [k, { value: f?.value ?? null, check: Boolean(f?.value && f.low) }];
  })) as CardPhotoBody['fields'];
  return { read: x.reason === null && PUBLIC_FIELDS.some((k) => Boolean(x.fields[k]?.value)), fields };
}

export function createAliCardPhotoRouter(base: string, deps: CardPhotoDeps = defaultCardPhotoDeps): Router {
  const router = Router();
  const sessionLimiter = rateLimit({
    windowMs: CARD_PHOTO_SESSION_WINDOW_MS, max: CARD_PHOTO_PER_SESSION, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `card-photo:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
  });
  const ipCeiling = rateLimit({
    windowMs: 60 * 60 * 1000, max: CARD_PHOTO_PER_IP_HOUR, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `card-photo-ip:${ip(req)}`, message: TOO_MANY,
  });
  const knownSession = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (await deps.sessionExists(sessionKey(req))) { next(); return; }
      res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_card_photo_failed', correlationId: correlationIdOf(res), outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError' });
      res.status(500).json({ error: 'That photo did not send. Type your details instead.' });
    }
  };
  const removeTemps = (req: Request) => Promise.all(connectTempPaths(req).map((p) => fs.promises.rm(p, { force: true })));
  const upload = (req: Request, res: Response, next: NextFunction) => connectUpload.single('file')(req, res, (err?: unknown) => {
    if (!err) return next();
    void removeTemps(req).then(() => {
      const status = captureUploadErrorStatus(err) ?? 400;
      res.status(status).json({ error: status === 413 ? 'That photo is over 25 MB.' : 'Send one photo of your card.' });
    });
  });

  router.post(`${base}/session/:id/card-photo`, sessionLimiter, ipCeiling, withCorrelationId, knownSession, upload, async (req: Request, res: Response) => {
    const cid = correlationIdOf(res);
    const started = Date.now();
    let stored: StoredCapture | null = null;
    let out: { status: number; body: unknown; ok?: CardPhotoBody };
    try {
      if (!req.file) out = { status: 400, body: { error: 'Send one photo of your card.' } };
      else {
        stored = await deps.store(req.file.path);
        if (stored.kind !== 'photo') out = { status: 415, body: { error: 'That is not a photo we can read.' } };
        else {
          const ok = publicFields(await deps.extract(stored.path, cid));
          out = { status: 200, body: ok, ok };
        }
      }
    } catch (err) {
      const status = captureUploadErrorStatus(err);
      if (status) out = { status, body: { error: 'That is not a photo we can read.' } };
      else {
        logConnect({ level: 'error', event: 'synapse_connect_card_photo_failed', correlationId: cid, outcome: 'failure', errorClass: (err as Error)?.name || 'UnknownError',
          context: { message: (err as Error)?.message?.slice(0, 200) } });
        out = { status: 500, body: { error: 'That photo did not send. Type your details instead.' } };
      }
    }
    if (stored) await fs.promises.rm(stored.path, { force: true });
    await removeTemps(req);
    res.setHeader('Cache-Control', 'no-store');
    if (!out.ok) { res.status(out.status).json(out.body); return; }
    sendValidated(res, CardPhotoResponse, out.ok, 'synapse_connect_card_photo');
    logConnect({ level: 'info', event: 'synapse_connect_card_photo_read', correlationId: cid, outcome: out.ok.read ? 'success' : 'partial', durationMs: Date.now() - started,
      context: { session_id: sessionKey(req), read: out.ok.read } });
  });

  return router;
}
