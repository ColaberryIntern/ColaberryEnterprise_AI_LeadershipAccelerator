import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { WorkflowError, type Actor } from '../services/content/contentWorkflowService';
import {
  acceptClip, adjustClip, defaultClipDeps, dismissClip, listClips, suggestClips, type ClipDeps,
} from '../services/brandContent/clipSuggest';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * Brand clip suggestions and review over HTTP (BE5.3), mounted beside the video library on both surfaces:
 *   admin  /api/admin/marketing/brand-content/videos   (requireAdmin)
 *   board  /api/board/brand-engine/videos              (requireBoard; SYNAPSE)
 *
 *   GET  <base>/:videoId/clips?brandId=                    -> { clips: ClipView[] }
 *   POST <base>/:videoId/clips?brandId=                    -> 201 { clips, already }  (200 when they existed; no AI call)
 *   POST <base>/clips/:clipId/adjust?brandId=  {start_ms, end_ms}  -> { clip }
 *   POST <base>/clips/:clipId/accept?brandId=              -> 201 { clip, already }  (200 when already accepted)
 *   POST <base>/clips/:clipId/dismiss?brandId=             -> { clip }
 *
 * Access is the queue's: only the brand's approver. Answers: 400 bad input, 403 not the approver, 404 no program,
 * video or clip, 409 no finished transcript, daily cap reached, or the clip already decided, 502 the suggester failed
 * (nothing stored, safe to press again), 500 logged with nothing leaked.
 */
const Query = z.object({ brandId: z.string().uuid() }).strict();
const Id = z.string().uuid();
const AdjustIn = z.object({ start_ms: z.number().int().min(0), end_ms: z.number().int().min(0) }).strict();

const CaptionOut = z.object({ start_ms: z.number(), end_ms: z.number(), text: z.string() }).strict();
const SpecOut = z.object({
  version: z.literal(1), source_start: z.string(), source_end: z.string(), start_ms: z.number(), end_ms: z.number(),
  duration_s: z.number(), hook: z.string(), problem: z.string(), captions: z.array(CaptionOut), script: z.string(),
}).strict();
const ClipOut = z.object({
  id: z.string(), source_id: z.string(), start_ms: z.number(), end_ms: z.number(), hook: z.string(), problem: z.string(),
  confidence: z.enum(['normal', 'lower']), status: z.enum(['suggested', 'accepted', 'dismissed']),
  derived_asset_id: z.string().nullable(), produce_status: z.enum(['spec_only', 'queued', 'cutting', 'cut', 'failed']).nullable(),
  produce_error: z.string().nullable(), media: z.enum(['needs_media', 'ready']), spec: SpecOut.nullable(), excerpt: z.string(),
}).strict();
const ListOut = z.object({ clips: z.array(ClipOut) }).strict();
const SuggestOut = z.object({ clips: z.array(ClipOut), already: z.boolean() }).strict();
const OneOut = z.object({ clip: ClipOut }).strict();
const AcceptOut = z.object({ clip: ClipOut, already: z.boolean() }).strict();

export function makeClipsRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  deps: () => ClipDeps = defaultClipDeps,
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
): Router {
  const router = Router();
  const event = (e: string) => `brand_clips_${surface}_${e}`;

  async function front(req: Request, res: Response): Promise<{ program: ProgramView; actor: Actor } | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: 'Only the approver of this brand can review its clips' }); return null; }
    return { program, actor };
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError && err.status !== 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not do that. Reload to see the clips, then try again.' });
  }

  function param(req: Request, res: Response, name: 'videoId' | 'clipId'): string | null {
    const id = Id.safeParse(req.params[name]);
    if (!id.success) { res.status(400).json({ error: `${name} must be a UUID`, error_class: 'ValidationError' }); return null; }
    return id.data;
  }

  router.get(`${base}/:videoId/clips`, guard, async (req, res) => {
    try {
      const id = param(req, res, 'videoId');
      if (!id) return;
      const f = await front(req, res);
      if (!f) return;
      sendValidated(res, ListOut, { clips: await listClips(f.program, id, deps()) }, event('list'));
    } catch (err) { refuse(res, err, 'list'); }
  });

  router.post(`${base}/:videoId/clips`, guard, async (req, res) => {
    try {
      const id = param(req, res, 'videoId');
      if (!id) return;
      const f = await front(req, res);
      if (!f) return;
      const out = await suggestClips(f.program, id, deps());
      res.status(out.already ? 200 : 201);
      sendValidated(res, SuggestOut, out, event('suggest'));
    } catch (err) { refuse(res, err, 'suggest'); }
  });

  router.post(`${base}/clips/:clipId/adjust`, guard, async (req, res) => {
    try {
      const id = param(req, res, 'clipId');
      if (!id) return;
      const body = AdjustIn.safeParse(req.body);
      if (!body.success) { res.status(400).json({ error: 'start_ms and end_ms must be whole milliseconds', error_class: 'ValidationError' }); return; }
      const f = await front(req, res);
      if (!f) return;
      sendValidated(res, OneOut, { clip: await adjustClip(f.program, id, body.data.start_ms, body.data.end_ms, deps()) }, event('adjust'));
    } catch (err) { refuse(res, err, 'adjust'); }
  });

  router.post(`${base}/clips/:clipId/accept`, guard, async (req, res) => {
    try {
      const id = param(req, res, 'clipId');
      if (!id) return;
      const f = await front(req, res);
      if (!f) return;
      const out = await acceptClip(f.program, id, f.actor.adminId ?? null, deps());
      res.status(out.already ? 200 : 201);
      sendValidated(res, AcceptOut, out, event('accept'));
    } catch (err) { refuse(res, err, 'accept'); }
  });

  router.post(`${base}/clips/:clipId/dismiss`, guard, async (req, res) => {
    try {
      const id = param(req, res, 'clipId');
      if (!id) return;
      const f = await front(req, res);
      if (!f) return;
      sendValidated(res, OneOut, { clip: await dismissClip(f.program, id, deps()) }, event('dismiss'));
    } catch (err) { refuse(res, err, 'dismiss'); }
  });

  return router;
}
