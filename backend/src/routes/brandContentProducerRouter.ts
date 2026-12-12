import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { WorkflowError } from '../services/content/contentWorkflowService';
import { deliverMaster, producerBriefs, type ProducerStore } from '../services/brandContent/producerDesk';
import { isProgramProducer } from '../services/brandContent/producerRule';
import { isProgramApprover, type AdminPayload } from '../services/brandContent/approverRule';
import type { VideoStore } from '../services/brandContent/videoLibrary';
import { addDays, isoWeekday } from '../services/brandContent/zonedTime';
import { centralDateKey } from '../services/centralDate';
import { logFailure, sendValidated } from './campusRoutes';
import { sqlBrandProgramLister } from './board/boardBrandEngineRoutes';

/**
 * The producer page's API (BE6.2, BCE-40), admin site only:
 *
 *   GET  <base>/brands                                  -> { brands: [{ brand_id, name }] }   the brands this admin produces for
 *   GET  <base>?brandId=[&week=YYYY-MM-DD]              -> { week_start, briefs: ProducerBriefOut[] }  this week and next
 *   POST <base>/:briefId/master?brandId=  { asset_id } | { url }  -> { brief, already }
 *
 * WHO: a producer of the brand (producer_admin_ids) or the brand's approver. Producers see released briefs only and
 * deliver masters; there is no approve, script, publish or edit route here, and the queue, script and composer routes
 * refuse a producer on the server (producerRule.ts). Answers: 400 bad input, 403 not a producer or the approver of this
 * brand, 404 no program / brief not released / file not in the library, 409 the brief changed, 500 logged, nothing leaked.
 */
const Query = z.object({ brandId: z.string().uuid(), week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const Id = z.string().uuid();
const MasterIn = z.union([
  z.object({ asset_id: z.string().uuid() }).strict(),
  z.object({ url: z.string().trim().min(1).max(2048) }).strict(),
]);

const BriefOut = z.object({
  id: z.string(), local_date: z.string(), slot_key: z.string(), series_name: z.string(), host: z.enum(['real', 'avatar']),
  format: z.enum(['short', 'long_form']), script_kind: z.enum(['script', 'outline']), script: z.string(), hook: z.string(),
  on_screen_text: z.array(z.string()), length_s_min: z.number(), length_s_max: z.number(), aspect_ratio: z.string(),
  next_step: z.string(), source_links: z.array(z.string()), due_date: z.string(), disclosure_line: z.string().nullable(),
  status: z.enum(['ready', 'delivered']), master_asset_id: z.string().nullable(), delivered_at: z.string().nullable(),
}).strict();
const ListOut = z.object({ week_start: z.string(), briefs: z.array(BriefOut) }).strict();
const DeliverOut = z.object({ brief: BriefOut, already: z.boolean() }).strict();
const BrandsOut = z.object({ brands: z.array(z.object({ brand_id: z.string(), name: z.string() }).strict()) }).strict();

export type ProducerActor = { adminId: string | null; role: 'producer' | 'approver' };
export type ProgramLister = () => Promise<Array<{ program: ProgramView; name: string }>>;

const adminOf = (req: Request): AdminPayload => (req as Request & { admin?: AdminPayload }).admin ?? {};

/** A producer of the brand, or its approver. Anyone else: null (403). */
export function producerActor(admin: AdminPayload, program: ProgramView): ProducerActor | null {
  if (isProgramProducer(admin.sub, program)) return { adminId: admin.sub ?? null, role: 'producer' };
  if (isProgramApprover(admin, program)) return { adminId: admin.sub ?? null, role: 'approver' };
  return null;
}

export interface ProducerRouterDeps {
  store?: ProducerStore;
  videos?: VideoStore;
  programFor?: (brandId: string) => Promise<ProgramView | null>;
  programs?: ProgramLister;
  now?: () => Date;
}

export function makeProducerRouter(base: string, guard: RequestHandler, deps: ProducerRouterDeps = {}): Router {
  const router = Router();
  const programFor = deps.programFor ?? ((b: string) => sequelizeProgramStore.getByBrand(b));
  const now = deps.now ?? (() => new Date());
  const event = (e: string) => `brand_producer_${e}`;

  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkflowError && err.status !== 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(event(`${name}_failed`), err);
    if (!res.headersSent) res.status(500).json({ error: 'Could not do that. Reload the page, then try again.' });
  }

  async function front(req: Request, res: Response): Promise<{ program: ProgramView; actor: ProducerActor; week?: string } | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID; week, if given, YYYY-MM-DD' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = producerActor(adminOf(req), program);
    if (!actor) { res.status(403).json({ error: 'Only this brand\'s producers and its approver can open its video briefs', error_class: 'NotProducer' }); return null; }
    return { program, actor, week: q.data.week };
  }

  router.get(`${base}/brands`, guard, async (req, res) => {
    try {
      const lister = deps.programs ?? sqlBrandProgramLister;
      const admin = adminOf(req);
      const mine = (await lister()).filter(({ program }) => producerActor(admin, program) !== null);
      sendValidated(res, BrandsOut, { brands: mine.map(({ program, name }) => ({ brand_id: program.brand_id, name })) }, event('brands'));
    } catch (err) { refuse(res, err, 'brands'); }
  });

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (!ctx) return;
      const today = ctx.week ?? centralDateKey(now().getTime());
      const monday = addDays(today, -isoWeekday(today));
      const briefs = await producerBriefs(ctx.program.brand_id, monday, addDays(monday, 13), deps.store);
      sendValidated(res, ListOut, { week_start: monday, briefs }, event('read'));
    } catch (err) { refuse(res, err, 'read'); }
  });

  router.post(`${base}/:briefId/master`, guard, async (req, res) => {
    try {
      const id = Id.safeParse(req.params.briefId);
      if (!id.success) { res.status(400).json({ error: 'briefId must be a UUID', error_class: 'ValidationError' }); return; }
      const body = MasterIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'Send asset_id (a file in the brand library) or url (a link to the video)', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await deliverMaster(
        { tenantId: ctx.program.tenant_id, brandId: ctx.program.brand_id, briefId: id.data, master: body.data, actorAdminId: ctx.actor.adminId },
        deps.store, deps.videos,
      );
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'info', service: 'brand_content', event: event('master_delivered'), outcome: 'success',
        context: { brand_id: ctx.program.brand_id, brief_id: id.data, asset_id: out.brief.master_asset_id, admin_id: ctx.actor.adminId, role: ctx.actor.role, already: out.already },
      }));
      sendValidated(res, DeliverOut, out, event('deliver'));
    } catch (err) { refuse(res, err, 'deliver'); }
  });

  return router;
}
