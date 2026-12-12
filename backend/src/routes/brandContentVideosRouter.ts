import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import type { Actor } from '../services/content/contentWorkflowService';
import { WorkflowError } from '../services/content/contentWorkflowService';
import {
  BULK_MAX, FACET_MAX, addVideoLink, bulkAddVideoLinks, linkSessionRecordings, listVideos, sequelizeVideoStore, tagVideo,
  type VideoStore,
} from '../services/brandContent/videoLibrary';
import { addDays } from '../services/brandContent/zonedTime';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * The brand video library's HTTP surface (BE5.1), built once and mounted twice beside the ideas inbox:
 *   admin  /api/admin/marketing/brand-content/videos   (requireAdmin; the phone page)
 *   board  /api/board/brand-engine/videos              (requireBoard; SYNAPSE)
 *
 *   GET  <base>?brandId=                                          -> { videos: VideoView[] }
 *   POST <base>?brandId=            { url, title?, problem?, audience?, session? }   -> 201 { video, already } (200 when already)
 *   POST <base>/bulk?brandId=       { links: string | string[], problem?, audience?, session? } -> { created, already, invalid, videos }
 *   POST <base>/recordings?brandId= { weeks? }                    -> { created, already, skipped }  (Monday recordings)
 *   POST <base>/:videoId/tags?brandId= { problem?, audience?, session? }  -> { video }
 *
 * Uploads are NOT here: a video file goes through the existing library upload (POST
 * /api/admin/marketing/library/file, nginx 201m, checksum dedup, 413 over the video cap) and shows up in
 * GET by its type. Every body here is small JSON, so nginx's default limit is enough.
 *
 * Access is the queue's: only the brand's approver. Answers: 400 bad input, 404 no program / no such
 * video, 403 not the approver, 500 logged with nothing leaked.
 */

const Query = z.object({ brandId: z.string().uuid() }).strict();
const VideoId = z.string().uuid();
const FacetValue = z.string().trim().max(FACET_MAX).nullish();
const Facets = { problem: FacetValue, audience: FacetValue, session: FacetValue };
const AddIn = z.object({ url: z.string().trim().min(1).max(2048), title: z.string().trim().max(300).nullish(), ...Facets }).strict();
const BulkIn = z.object({
  links: z.union([z.string().max(BULK_MAX * 2100), z.array(z.string().max(2048)).max(BULK_MAX * 2)]),
  ...Facets,
}).strict();
const TagsIn = z.object(Facets).strict();
const RecordingsIn = z.object({ weeks: z.number().int().min(1).max(52).optional() }).strict();

const VideoOut = z.object({
  id: z.string(), kind: z.enum(['file', 'link']), title: z.string(), source: z.string(), url: z.string().nullable(),
  duration_ms: z.number().nullable(), problem: z.array(z.string()), audience: z.array(z.string()), session: z.array(z.string()),
  tags: z.array(z.string()), live_session_id: z.string().nullable(), created_at: z.string(),
}).strict();
const ListOut = z.object({ videos: z.array(VideoOut) }).strict();
const AddOut = z.object({ video: VideoOut, already: z.boolean() }).strict();
const BulkOut = z.object({
  created: z.number(), already: z.number(),
  invalid: z.array(z.object({ line: z.number(), url: z.string(), reason: z.string() }).strict()),
  videos: z.array(VideoOut),
}).strict();
const RecordingsOut = z.object({ created: z.number(), already: z.number(), skipped: z.number() }).strict();
const TagOut = z.object({ video: VideoOut }).strict();

const facetsOf = (b: { problem?: string | null; audience?: string | null; session?: string | null }) =>
  ({ problem: b.problem, audience: b.audience, session: b.session });

export function makeVideosRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  store: () => VideoStore = () => sequelizeVideoStore,
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
  today: () => string = () => new Date().toISOString().slice(0, 10),
): Router {
  const router = Router();
  const event = (e: string) => `brand_videos_${surface}_${e}`;

  type Ctx = { program: ProgramView; actor: Actor };
  async function front(req: Request, res: Response): Promise<Ctx | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: 'Only the approver of this brand can use its videos' }); return null; }
    return { program, actor };
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError && err.status < 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not save that. Reload to see your videos, then try again.' });
  }

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (!ctx) return;
      sendValidated(res, ListOut, { videos: await listVideos(store(), ctx.program.brand_id) }, event('list'));
    } catch (err) { refuse(res, err, 'list'); }
  });

  router.post(base, guard, async (req, res) => {
    try {
      const body = AddIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: `A video needs a link; tags are up to ${FACET_MAX} characters`, error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await addVideoLink(store(), {
        tenantId: ctx.program.tenant_id, brandId: ctx.program.brand_id, url: body.data.url, title: body.data.title,
        facets: facetsOf(body.data), uploadedBy: ctx.actor.adminId ?? null,
      });
      res.status(out.already ? 200 : 201);
      sendValidated(res, AddOut, out, event('add'));
    } catch (err) { refuse(res, err, 'add'); }
  });

  router.post(`${base}/bulk`, guard, async (req, res) => {
    try {
      const body = BulkIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: `Paste up to ${BULK_MAX} links`, error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await bulkAddVideoLinks(store(), {
        tenantId: ctx.program.tenant_id, brandId: ctx.program.brand_id, links: body.data.links, facets: facetsOf(body.data),
        uploadedBy: ctx.actor.adminId ?? null,
      });
      sendValidated(res, BulkOut, out, event('bulk'));
    } catch (err) { refuse(res, err, 'bulk'); }
  });

  router.post(`${base}/recordings`, guard, async (req, res) => {
    try {
      const body = RecordingsIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'weeks is 1 to 52', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await linkSessionRecordings(store(), {
        tenantId: ctx.program.tenant_id, brandId: ctx.program.brand_id, since: addDays(today(), -7 * (body.data.weeks ?? 12)),
        uploadedBy: ctx.actor.adminId ?? null,
      });
      sendValidated(res, RecordingsOut, out, event('recordings'));
    } catch (err) { refuse(res, err, 'recordings'); }
  });

  router.post(`${base}/:videoId/tags`, guard, async (req, res) => {
    try {
      const id = VideoId.safeParse(req.params.videoId);
      const body = TagsIn.safeParse(req.body ?? {});
      if (!id.success || !body.success) { res.status(400).json({ error: `Invalid tags (up to ${FACET_MAX} characters each)`, error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const given = Object.fromEntries(Object.entries(body.data).filter(([, v]) => v !== undefined));
      sendValidated(res, TagOut, { video: await tagVideo(store(), ctx.program.brand_id, id.data, given) }, event('tags'));
    } catch (err) { refuse(res, err, 'tags'); }
  });

  return router;
}
