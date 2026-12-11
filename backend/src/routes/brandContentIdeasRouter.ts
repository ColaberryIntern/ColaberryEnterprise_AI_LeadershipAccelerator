import { Router, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import type { Actor } from '../services/content/contentWorkflowService';
import {
  IdeaError, captureText, captureVoice, defaultInboxDeps, dismissIdea, listIdeas, retryTranscription, type InboxDeps,
} from '../services/brandContent/ideasInbox';
import { markShipped } from '../services/brandContent/ideaSources/shippedWork';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * The ideas inbox's HTTP surface (BE3.1), built once and mounted twice beside the approval queue:
 *   admin  /api/admin/marketing/brand-content/ideas   (requireAdmin; the phone page)
 *   board  /api/board/brand-engine/ideas              (requireBoard; SYNAPSE)
 *
 *   GET  <base>?brandId=                                   -> { ideas: IdeaView[] }
 *   POST <base>?brandId=        { text, pillar?, capture_id? }          -> 201 { idea, already }   (200 when already)
 *   POST <base>/voice?brandId=  multipart: audio (<= 25 MB), capture_id?, pillar?  -> 201 { idea, already }
 *   POST <base>/shipped?brandId= { ref, description, pillar? } -> 201 { idea, already }   (BE3.2: mark shipped work as shareable)
 *   POST <base>/:ideaId/dismiss?brandId=  {}               -> { idea, already }
 *   POST <base>/:ideaId/retry?brandId=    {}               -> { idea }
 *
 * Access is the queue's: only the brand's approver (Ali when none is set). Answers: 400 bad input,
 * 404 no program / no such idea, 403 not the approver, 409 NothingToRetry / TooManyAttempts,
 * 413 audio over 25 MB, 415 not audio, 500 logged with nothing leaked.
 */

/** whisper-1 accepts up to 25 MB per file. */
export const VOICE_MAX_BYTES = 25 * 1024 * 1024;
const AUDIO_EXT: Record<string, string> = {
  'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac',
  'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'video/webm': '.webm', 'video/mp4': '.mp4',
};
const baseMime = (m: string) => m.split(';')[0].trim().toLowerCase();

const Query = z.object({ brandId: z.string().uuid() }).strict();
const IdeaId = z.string().uuid();
const CaptureId = z.string().uuid().nullish();
const Pillar = z.string().trim().min(1).max(60).nullish();
const TextIn = z.object({ text: z.string().trim().min(1).max(3000), pillar: Pillar, capture_id: CaptureId }).strict();
const VoiceFields = z.object({ pillar: Pillar, capture_id: CaptureId }).strict();
const Empty = z.object({}).strict();
const ShippedIn = z.object({ ref: z.string().trim().min(1).max(500), description: z.string().trim().min(1).max(200), pillar: Pillar }).strict();

const TranscriptionOut = z.object({
  status: z.enum(['pending', 'done', 'failed', 'paused_cap']), error_class: z.string().nullable(), attempts: z.number(), updated_at: z.string(),
}).strict();
const IdeaOut = z.object({
  id: z.string(), title: z.string(), body: z.string(), source: z.string(), source_ref: z.string().nullable(), pillar: z.string().nullable(),
  state: z.enum(['new', 'planned', 'used', 'dismissed']), created_at: z.string(), transcription: TranscriptionOut.nullable(), note: z.boolean(),
}).strict();
const ListOut = z.object({ ideas: z.array(IdeaOut) }).strict();
const CaptureOut = z.object({ idea: IdeaOut, already: z.boolean() }).strict();
const RetryOut = z.object({ idea: IdeaOut }).strict();

const voiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: VOICE_MAX_BYTES, files: 1, fields: 4 } }).single('audio');

export function makeIdeasRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  deps: () => InboxDeps = defaultInboxDeps,
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
): Router {
  const router = Router();
  const event = (e: string) => `brand_ideas_${surface}_${e}`;

  type Ctx = { program: ProgramView; actor: Actor };
  async function front(req: Request, res: Response): Promise<Ctx | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: 'Only the approver of this brand can use its ideas' }); return null; }
    return { program, actor };
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof IdeaError) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not save that. Reload to see your ideas, then try again.' });
  }

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (!ctx) return;
      sendValidated(res, ListOut, { ideas: await listIdeas(ctx.program.brand_id, deps()) }, event('list'));
    } catch (err) { refuse(res, err, 'list'); }
  });

  router.post(base, guard, async (req, res) => {
    try {
      const body = TextIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'An idea needs text (up to 3000 characters)' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await captureText(ctx.program, ctx.actor, body.data, deps());
      res.status(out.already ? 200 : 201);
      sendValidated(res, CaptureOut, out, event('capture'));
    } catch (err) { refuse(res, err, 'capture'); }
  });

  router.post(`${base}/voice`, guard, (req, res, next) => {
    voiceUpload(req, res, (err: unknown) => {
      if (!err) { next(); return; }
      const code = (err as { code?: string }).code;
      if (code === 'LIMIT_FILE_SIZE') { res.status(413).json({ error: 'Voice notes can be up to 25 MB', error_class: 'TooLarge' }); return; }
      res.status(400).json({ error: 'Send one audio file in the field "audio"', error_class: 'ValidationError' });
    });
  }, async (req, res) => {
    try {
      const file = (req as Request & { file?: Express.Multer.File }).file;
      const fields = VoiceFields.safeParse(req.body ?? {});
      if (!file || !fields.success) { res.status(400).json({ error: 'Send one audio file in the field "audio"', error_class: 'ValidationError' }); return; }
      const ext = AUDIO_EXT[baseMime(file.mimetype)];
      if (!ext) { res.status(415).json({ error: 'That file is not a voice recording', error_class: 'UnsupportedMedia' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await captureVoice(ctx.program, ctx.actor, { bytes: file.buffer, ext, ...fields.data }, deps());
      res.status(out.already ? 200 : 201);
      sendValidated(res, CaptureOut, out, event('voice'));
    } catch (err) { refuse(res, err, 'voice'); }
  });

  router.post(`${base}/shipped`, guard, async (req, res) => {
    try {
      const body = ShippedIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'Give a link or id (up to 500 characters) and one line on what shipped (up to 200)' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await markShipped(ctx.program, ctx.actor, body.data, deps());
      res.status(out.already ? 200 : 201);
      sendValidated(res, CaptureOut, out, event('shipped'));
    } catch (err) { refuse(res, err, 'shipped'); }
  });

  function action(name: 'dismiss' | 'retry', run: (ctx: Ctx, ideaId: string) => Promise<unknown>, out: z.ZodTypeAny): void {
    router.post(`${base}/:ideaId/${name}`, guard, async (req, res) => {
      try {
        const id = IdeaId.safeParse(req.params.ideaId);
        if (!id.success || !Empty.safeParse(req.body ?? {}).success) { res.status(400).json({ error: `Invalid ${name} request` }); return; }
        const ctx = await front(req, res);
        if (!ctx) return;
        sendValidated(res, out, await run(ctx, id.data), event(name));
      } catch (err) { refuse(res, err, name); }
    });
  }
  action('dismiss', (c, id) => dismissIdea(c.program, id, deps()), CaptureOut);
  action('retry', async (c, id) => ({ idea: await retryTranscription(c.program, id, deps()) }), RetryOut);
  return router;
}
