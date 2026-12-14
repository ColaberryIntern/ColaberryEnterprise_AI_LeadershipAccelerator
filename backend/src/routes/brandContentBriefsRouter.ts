import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { WorkflowError, type Actor } from '../services/content/contentWorkflowService';
import { approveScript, briefContext, editScript, listBriefs } from '../services/brandContent/videoBriefs';
import { videoMixGuard } from '../services/brandContent/videoMixGuard';
import type { BriefStore } from '../services/brandContent/videoBriefStore';
import { addDays, isoWeekday } from '../services/brandContent/zonedTime';
import { centralDateKey } from '../services/centralDate';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * Video briefs and avatar script approval over HTTP (BE6.1, BCE-39, BCE-41), mounted on both surfaces:
 *   admin  /api/admin/marketing/brand-content/briefs   (requireAdmin)
 *   board  /api/board/brand-engine/briefs              (requireBoard; the SYNAPSE Brand tab)
 *
 *   GET  <base>?brandId=[&week=YYYY-MM-DD]                          -> { week_start, briefs: BriefOut[] }
 *   POST <base>/:briefId/approve-script?brandId=  { script_hash }   -> { brief, already }
 *   POST <base>/:briefId/script?brandId=          { script_hash, script } -> { brief, invalidated }
 *
 * Access is the queue's: only the brand's approver. script_hash is the hash of the script the person read, so an
 * approval can never land on words they did not see. Answers: 400 bad input, 403 not the approver, 404 no program or
 * brief, 409 StaleScript, AvatarBlockedTopic, NotAvatar or BriefClosed, 500 logged with nothing leaked.
 */
const Query = z.object({ brandId: z.string().uuid(), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const Id = z.string().uuid();
const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const ApproveIn = z.object({ script_hash: Hash }).strict();
const EditIn = z.object({ script_hash: Hash, script: z.string().trim().min(1).max(6000) }).strict();

const BriefOut = z.object({
  id: z.string(), brand_id: z.string(), slot_id: z.string().nullable(), local_date: z.string(), slot_key: z.string(),
  series_key: z.string(), series_name: z.string(), host: z.enum(['real', 'avatar']), format: z.enum(['short', 'long_form']),
  script_kind: z.enum(['script', 'outline']), script: z.string(), script_hash: z.string(), hook: z.string(),
  on_screen_text: z.array(z.string()), length_s_min: z.number(), length_s_max: z.number(), aspect_ratio: z.string(),
  next_step: z.string(), source_links: z.array(z.string()), due_date: z.string(), disclosure_line: z.string().nullable(),
  blocked_topics: z.array(z.string()), status: z.enum(['waiting_on_ali', 'ready', 'delivered', 'published', 'cancelled']),
  script_approved: z.boolean(), script_approved_at: z.string().nullable(),
}).strict();
const MixOut = z.object({
  ok: z.boolean(), videos: z.number(), real: z.number(), avatar: z.number(), avatar_share: z.number(),
  flags: z.array(z.object({ rule: z.enum(['no_real_host', 'avatar_share', 'avatar_blocked_topic']), brief_id: z.string().nullable(), message: z.string() }).strict()),
}).strict();
const ListOut = z.object({ week_start: z.string(), briefs: z.array(BriefOut), mix: MixOut }).strict();
const ApproveOut = z.object({ brief: BriefOut, already: z.boolean() }).strict();
const EditOut = z.object({ brief: BriefOut, invalidated: z.boolean() }).strict();

export function makeBriefsRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  store?: BriefStore,
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
  now: () => Date = () => new Date(),
): Router {
  const router = Router();
  const event = (e: string) => `brand_briefs_${surface}_${e}`;

  async function front(req: Request, res: Response): Promise<{ program: ProgramView; actor: Actor; week?: string } | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID; week, if given, YYYY-MM-DD' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: 'Only the approver of this brand can see and approve its video scripts' }); return null; }
    return { program, actor, week: q.data.week };
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError && err.status !== 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not do that. Reload to see the briefs, then try again.' });
  }

  function briefId(req: Request, res: Response): string | null {
    const id = Id.safeParse(req.params.briefId);
    if (!id.success) { res.status(400).json({ error: 'briefId must be a UUID', error_class: 'ValidationError' }); return null; }
    return id.data;
  }

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (!ctx) return;
      const day = ctx.week ?? centralDateKey(now().getTime());
      const monday = addDays(day, -isoWeekday(day));
      const briefs = await listBriefs(ctx.program.brand_id, monday, store);
      // BE6.4 (BCE-48): flag a week outside the avatar rules. A flag, never an edit: Ali decides what to change.
      const mix = videoMixGuard(briefs, briefContext(ctx.program).blocked_topics);
      sendValidated(res, ListOut, { week_start: monday, briefs, mix }, event('read'));
    } catch (err) { refuse(res, err, 'read'); }
  });

  router.post(`${base}/:briefId/approve-script`, guard, async (req, res) => {
    try {
      const id = briefId(req, res);
      if (!id) return;
      const body = ApproveIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'script_hash must be the 64-character hash of the script you read', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await approveScript(ctx.program.brand_id, id, body.data.script_hash, ctx.actor, store);
      console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'brand_content', event: event('approve_script'), outcome: 'success',
        context: { brand_id: ctx.program.brand_id, brief_id: id, already: out.already, actor_admin_id: ctx.actor.adminId ?? null } }));
      sendValidated(res, ApproveOut, out, event('approve_script'));
    } catch (err) { refuse(res, err, 'approve_script'); }
  });

  router.post(`${base}/:briefId/script`, guard, async (req, res) => {
    try {
      const id = briefId(req, res);
      if (!id) return;
      const body = EditIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'Send script_hash (the script you read) and the new script, up to 6000 characters', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await editScript(ctx.program.brand_id, id, body.data.script_hash, body.data.script, store);
      console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'brand_content', event: event('edit_script'), outcome: 'success',
        context: { brand_id: ctx.program.brand_id, brief_id: id, invalidated: out.invalidated, actor_admin_id: ctx.actor.adminId ?? null } }));
      sendValidated(res, EditOut, out, event('edit_script'));
    } catch (err) { refuse(res, err, 'edit_script'); }
  });
  return router;
}
