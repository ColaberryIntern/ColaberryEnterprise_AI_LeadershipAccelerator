import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { approveSlot, editSlot, readWeek, rescheduleSlot, skipSlot } from '../services/brandContent/approvalQueue';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { NOT_APPROVER_MESSAGE } from '../services/brandContent/approverRule';
import { WorkflowError, type Actor } from '../services/content/contentWorkflowService';
import { sendValidated, logFailure } from './campusRoutes';

/**
 * The approval queue's HTTP surface (BE2.1), built ONCE and mounted twice with different sign-in:
 *   admin  /api/admin/marketing/brand-content/queue  (requireAdmin; routes/admin/brandContentQueueRoutes.ts)
 *   board  /api/board/brand-engine/queue             (requireBoard; routes/board/boardBrandEngineRoutes.ts)
 *
 *   GET  <base>?brandId=<uuid>[&week=YYYY-MM-DD]          -> QueueWeek
 *   POST <base>/:slotId/approve?brandId=   { revision, allow_link? }        -> { slot, already }
 *   POST <base>/:slotId/edit?brandId=      { revision, body }               -> { slot, invalidated, composer_url }
 *   POST <base>/:slotId/reschedule?brandId= { revision, scheduled_for }     -> { slot }
 *   POST <base>/:slotId/skip?brandId=      {}                               -> { slot, already }
 *
 * Answers: 401 no sign-in (the guard), 400 bad input, 404 no program for the brand or no such slot,
 * 403 not permitted on this brand, 409 a workflow refusal (StaleRevision, SlotPassed, NoPost,
 * SlotTaken, AlreadyPublishing, ValidationFailed, ...), 500 logged with nothing leaked.
 */

export interface QueueAccess {
  /** The signed-in person as the workflow's actor, or null when they may not act on this brand's queue. */
  actorFor(req: Request, program: ProgramView): Promise<Actor | null>;
}

const Query = z.object({ brandId: z.string().uuid(), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const SlotId = z.string().uuid();
const Revision = z.number().int().min(1);
const Approve = z.object({ revision: Revision, allow_link: z.boolean().optional() }).strict();
const Edit = z.object({ revision: Revision, body: z.string().trim().min(1).max(3000) }).strict();
const Reschedule = z.object({ revision: Revision, scheduled_for: z.string().datetime({ offset: true }) }).strict();
const Skip = z.object({}).strict();

const MediaOut = z.object({ url: z.string().nullable(), mime_type: z.string(), alt_text: z.string().nullable(), position: z.number() }).strict();
const ItemOut = z.object({
  id: z.string(), status: z.string(), revision: z.number(), title: z.string().nullable(), body: z.string().nullable(), scheduled_for: z.string().nullable(),
  media: z.array(MediaOut).optional(),
}).strict();
const SlotOut = z.object({
  id: z.string(), local_date: z.string(), slot_key: z.string(), scheduled_for: z.string(), pillar: z.string(), format: z.string(),
  state: z.string(), item: ItemOut.nullable(),
}).strict();
const WeekOut = z.object({ brand_id: z.string(), week_start: z.string(), today: z.string(), today_slots: z.array(SlotOut), week: z.array(SlotOut) }).strict();
const ApproveOut = z.object({ slot: SlotOut, already: z.boolean() }).strict();
const EditOut = z.object({ slot: SlotOut, invalidated: z.boolean(), composer_url: z.string() }).strict();
const RescheduleOut = z.object({ slot: SlotOut }).strict();

export function makeQueueRouter(
  base: string,
  guard: RequestHandler,
  access: QueueAccess,
  surface: 'admin' | 'board',
  programFor: (brandId: string) => Promise<ProgramView | null> = (b) => sequelizeProgramStore.getByBrand(b),
  now: () => Date = () => new Date(),
): Router {
  const router = Router();
  const event = (e: string) => `brand_queue_${surface}_${e}`;

  type Ctx = { program: ProgramView; actor: Actor };
  async function front(req: Request, res: Response): Promise<Ctx | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID; week, if given, YYYY-MM-DD' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: NOT_APPROVER_MESSAGE }); return null; }
    return { program, actor };
  }

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not update the queue. Reload to see where the post stands, then try again.' });
  }

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (!ctx) return;
      sendValidated(res, WeekOut, await readWeek(ctx.program.brand_id, now(), (req.query.week as string | undefined)), event('read'));
    } catch (err) { refuse(res, err, 'read'); }
  });

  function action<T>(name: string, schema: z.ZodType<T>, out: z.ZodTypeAny, run: (ctx: Ctx, slotId: string, body: T) => Promise<unknown>): void {
    router.post(`${base}/:slotId/${name}`, guard, async (req, res) => {
      try {
        const slot = SlotId.safeParse(req.params.slotId);
        const body = schema.safeParse(req.body ?? {});
        if (!slot.success || !body.success) { res.status(400).json({ error: `Invalid ${name} request` }); return; }
        const ctx = await front(req, res);
        if (!ctx) return;
        const result = await run(ctx, slot.data, body.data);
        console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'brand_content', event: event(name), outcome: 'success',
          context: { brand_id: ctx.program.brand_id, slot_id: slot.data, actor_admin_id: ctx.actor.adminId ?? null } }));
        sendValidated(res, out, result, event(name));
      } catch (err) { refuse(res, err, name); }
    });
  }

  const b = (c: Ctx) => c.program.brand_id;
  action('approve', Approve, ApproveOut, (c, s, x) => approveSlot(b(c), s, x.revision, c.actor, now(), ...(x.allow_link ? [{ allowLink: true }] : [])));
  action('edit', Edit, EditOut, (c, s, x) => editSlot(b(c), s, x.revision, x.body, c.actor));
  action('reschedule', Reschedule, RescheduleOut, async (c, s, x) => ({ slot: await rescheduleSlot(b(c), s, x.revision, new Date(x.scheduled_for), c.actor, now()) }));
  action('skip', Skip, ApproveOut, (c, s) => skipSlot(b(c), s, c.actor));
  return router;
}
