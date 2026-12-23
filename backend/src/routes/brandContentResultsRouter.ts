import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Actor } from '../services/content/contentWorkflowService';
import { WorkflowError } from '../services/content/contentWorkflowService';
import { importLinkedIn, saveManual } from '../services/brandContent/performance';
import { POST_KIND_KEYS, tagChoices } from '../services/brandContent/postKinds';
import { saveTags } from '../services/brandContent/postTagStore';
import { decideProposal, sequelizeProposalStore } from '../services/brandContent/gridProposalStore';
import { NUMBER_KEYS } from '../services/brandContent/performanceStore';
import { sequelizeProgramStore, type ProgramView } from '../services/brandContent/programStore';
import { readResults, type Line, type Results } from '../services/brandContent/results';
import { readWhatsWorking, type WhatsWorkingView } from '../services/brandContent/whatsWorkingView';
import { WorkbookError } from '../services/brandContent/xlsxRead';
import type { QueueAccess } from './brandContentQueueRouter';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * Results (BE7.3): what each post and video brought, and the networks' own numbers.
 *
 *   GET  <base>?brandId=                                     -> { rows, profile, direct, gone, totals }
 *   POST <base>/import?brandId=   multipart file, picked?    -> { saved, created, updated, captured_on, period_days, unmatched, unreadable }
 *   POST <base>/manual?brandId=   { kind, id, numbers }      -> { created }
 *   PATCH <base>/posts/:id/tags?brandId=  { post_kind?, pillar?, format? }  -> { post_kind, pillar, format }   (Release 5, W1)
 *   GET  <base>/whats-working?brandId=   -> groups with verdicts and post counts, and the pending grid changes (Release 5, W6)
 *   POST <base>/proposals/:id/approve?brandId=   -> { id, state: 'approved', changed }   (Release 5, W4; board since W6)
 *   POST <base>/proposals/:id/dismiss?brandId=   -> { id, state: 'dismissed', changed }
 *     409 when the proposal was decided the other way, or (approve) the grid changed since it was drafted; nothing written.
 *
 * `picked` is JSON: LinkedIn's id for a row to the post Ali says it is. The page sends the same file again with it.
 * Mounted on admin (all) and on the board for SYNAPSE (the two GETs and the grid-change decisions: files, typing and tags
 * are on the phone page).
 * Same approver rule as the queue. 400 bad input or unreadable file, 401, 403 not the approver, 404 no program or no such
 * post, 413 file over 900 KB (nginx's default is 1 MB for the whole request), 500 logged with nothing leaked.
 */
export const IMPORT_MAX_BYTES = 900 * 1024;
/** The `picked` field's cap. File + field + multipart envelope must stay under nginx's 1 MB default (asserted in brandResultsRoutes.test.ts). */
export const PICKED_MAX_BYTES = 100 * 1024;

const Query = z.object({ brandId: z.string().uuid() }).strict();
const NumberIn = z.number().int().min(0).max(1_000_000_000);
const Numbers = z.object(Object.fromEntries(NUMBER_KEYS.map((k) => [k, NumberIn.nullish()]))).strict();
const ManualIn = z.object({ kind: z.enum(['post', 'video']), id: z.string().uuid(), numbers: Numbers }).strict();
const Tag = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const TagsIn = z.object({ post_kind: z.enum(POST_KIND_KEYS).nullable().optional(), pillar: Tag(40), format: Tag(24) }).strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Choose at least one tag.' });
const ItemId = z.string().uuid();
const Picked = z.record(z.string().max(80), z.string().uuid()).refine((r) => Object.keys(r).length <= 500);

const n = z.number().int().nonnegative();
const LineOut = z.object({ clicks: n, sign_ups: n, booked: n }).strict();
const given = z.number().nullable();
const RowOut = LineOut.extend({
  kind: z.enum(['post', 'video']), id: z.string(), title: z.string(), url: z.string().nullable(), published_at: z.string(),
  pillar: z.string().nullable(), format: z.string().nullable(), post_kind: z.string().nullable(), first_for: n,
  numbers: z.object({
    source: z.enum(['api', 'import', 'manual']), captured_on: z.string(), period_days: n,
    impressions: given, engagements: given, reactions: given, comments: given, shares: given, clicks: given, views: given, watch_minutes: given, subscribers_gained: given,
  }).strict().nullable(),
}).strict();
const ChoiceOut = z.array(z.object({ key: z.string(), label: z.string() }).strict());
const ResultsOut = z.object({
  rows: z.array(RowOut), profile: LineOut, direct: LineOut, gone: LineOut, totals: LineOut,
  tag_choices: z.object({ post_kinds: ChoiceOut, pillars: ChoiceOut, formats: ChoiceOut }).strict(),
}).strict();
const VerdictOut = z.enum(['beats', 'trails', 'level', 'too_few']);
const PendingOut = z.object({
  id: z.string(), slot_key: z.string(), field: z.enum(['pillar', 'format']), from_value: z.string(), to_value: z.string(), reason: z.string(), expired: z.boolean(),
}).strict();
const WhatsWorkingOut = z.union([
  z.object({
    available: z.literal(true), week: z.string(), window_posts: n, min_posts: n, too_few: z.boolean(), brand_median: z.number(),
    groups: z.array(z.object({ dimension: z.enum(['post_kind', 'pillar', 'format']), value: z.string(), label: z.string(), verdict: VerdictOut, median: z.number(), posts: n }).strict()),
    pending: z.array(PendingOut),
  }).strict(),
  z.object({ available: z.literal(false), week: z.string(), error_class: z.string(), pending: z.array(PendingOut) }).strict(),
]);
const DecisionOut = z.object({ id: z.string(), state: z.enum(['approved', 'dismissed']), changed: z.boolean() }).strict();
const TagsOut = z.object({ post_kind: z.string().nullable(), pillar: z.string().nullable(), format: z.string().nullable() }).strict();
const ImportOut = z.object({
  saved: n, created: n, updated: n, captured_on: z.string(), period_days: n,
  unmatched: z.array(z.object({ ref: z.string(), url: z.string(), published_on: z.string().nullable(), reason: z.string() }).strict()),
  unreadable: z.array(z.object({ url: z.string(), reason: z.string() }).strict()),
}).strict();
const ManualOut = z.object({ created: z.boolean() }).strict();

const lineOut = (l: Line) => ({ clicks: l.clicks.n, sign_ups: l.leads.n, booked: l.booked.n });
/** Counts only: the row ids stay on the server. */
export function resultsOut(r: Results, program: Pick<ProgramView, 'fields'>): z.infer<typeof ResultsOut> {
  return {
    rows: r.rows.map((x) => {
      const numbers = x.numbers ? (({ id: _id, ...rest }) => rest)(x.numbers) : null;
      return { ...lineOut(x), kind: x.kind, id: x.id, title: x.title, url: x.url, published_at: x.published_at, pillar: x.pillar, format: x.format, post_kind: x.post_kind, first_for: x.first_for.n, numbers };
    }),
    profile: lineOut(r.profile), direct: lineOut(r.direct), gone: lineOut(r.gone),
    totals: { clicks: r.totals.clicks, sign_ups: r.totals.leads, booked: r.totals.booked },
    tag_choices: tagChoices(program),
  };
}

export interface ResultsDeps {
  programFor?: (brandId: string) => Promise<ProgramView | null>;
  read?: (brandId: string) => Promise<Results>;
  importFile?: typeof importLinkedIn;
  manual?: typeof saveManual;
  tags?: typeof saveTags;
  decide?: (brandId: string, id: string, action: 'approve' | 'dismiss', actorId: string | null) => ReturnType<typeof decideProposal>;
  whatsWorking?: (program: ProgramView) => Promise<WhatsWorkingView>;
}

type Ctx = { program: ProgramView; actor: Actor };
interface RouteKit {
  router: Router; base: string; guard: RequestHandler; surface: 'admin' | 'board';
  front: (req: Request, res: Response) => Promise<Ctx | null>;
  refuse: (res: Response, err: unknown, name: string) => void;
}

/** Release 5 (W4, W6): what's working and Ali's decision on a grid change. Mounted on both surfaces. */
function addWhatsWorkingRoutes(k: RouteKit, whatsWorking: (p: ProgramView) => Promise<WhatsWorkingView>, decide: NonNullable<ResultsDeps['decide']>): void {
  k.router.get(`${k.base}/whats-working`, k.guard, async (req, res) => {
    try {
      const ctx = await k.front(req, res);
      if (ctx) sendValidated(res, WhatsWorkingOut, await whatsWorking(ctx.program), `brand_results_${k.surface}_whats_working`);
    } catch (err) { k.refuse(res, err, 'read'); }
  });
  for (const action of ['approve', 'dismiss'] as const) {
    k.router.post(`${k.base}/proposals/:id/${action}`, k.guard, async (req, res) => {
      try {
        const id = ItemId.safeParse(req.params.id);
        if (!id.success) { res.status(400).json({ error: 'That is not a grid change id.', error_class: 'ValidationError' }); return; }
        const ctx = await k.front(req, res);
        if (!ctx) return;
        sendValidated(res, DecisionOut, await decide(ctx.program.brand_id, id.data, action, ctx.actor.adminId ?? null), `brand_results_proposal_${action}`);
      } catch (err) { k.refuse(res, err, 'proposal'); }
    });
  }
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: IMPORT_MAX_BYTES, files: 1, fields: 2, fieldSize: PICKED_MAX_BYTES } });

export function makeResultsRouter(base: string, guard: RequestHandler, access: QueueAccess, surface: 'admin' | 'board', deps: ResultsDeps = {}): Router {
  const router = Router();
  const programFor = deps.programFor ?? ((b: string) => sequelizeProgramStore.getByBrand(b));
  const read = deps.read ?? ((b: string) => readResults(b));
  const importFile = deps.importFile ?? importLinkedIn;
  const manual = deps.manual ?? saveManual;
  const tags = deps.tags ?? saveTags;
  const whatsWorking = deps.whatsWorking ?? ((p: ProgramView) => readWhatsWorking(p));
  const decide = deps.decide ?? ((b: string, id: string, action: 'approve' | 'dismiss', actor: string | null) => decideProposal(b, id, action, actor, sequelizeProposalStore));

  async function front(req: Request, res: Response): Promise<Ctx | null> {
    const q = Query.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'brandId must be a UUID' }); return null; }
    const program = await programFor(q.data.brandId);
    if (!program) { res.status(404).json({ error: 'This brand has no content program', error_class: 'NoProgram' }); return null; }
    const actor = await access.actorFor(req, program);
    if (!actor) { res.status(403).json({ error: 'Only the approver of this brand can see its results' }); return null; }
    return { program, actor };
  }
  function refuse(res: Response, err: unknown, name: string): void {
    if (err instanceof WorkbookError) { res.status(400).json({ error: err.message, error_class: err.name }); return; }
    if (err instanceof WorkflowError && err.status < 500) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
    logFailure(`brand_results_${surface}_${name}_failed`, err);
    if (!res.headersSent) res.status(500).json({ error: name === 'read' ? 'Could not load the results. Try again.' : 'Could not save that. Try again.' });
  }

  router.get(base, guard, async (req, res) => {
    try {
      const ctx = await front(req, res);
      if (ctx) sendValidated(res, ResultsOut, resultsOut(await read(ctx.program.brand_id), ctx.program), `brand_results_${surface}`);
    } catch (err) { refuse(res, err, 'read'); }
  });

  addWhatsWorkingRoutes({ router, base, guard, surface, front, refuse }, whatsWorking, decide);
  if (surface === 'board') return router;

  // Who is asking is settled before the file is read into memory.
  const allowed: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = await front(req, res);
      if (ctx) { res.locals.results = ctx; next(); }
    } catch (err) { refuse(res, err, 'import'); }
  };
  const oneFile: RequestHandler = (req, res, next) => upload.single('file')(req, res, (err: unknown) => {
    if (!err) { next(); return; }
    const tooBig = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'That file is too large to be a LinkedIn export.' : 'Send one file.', error_class: 'ValidationError' });
  });
  router.post(`${base}/import`, guard, allowed, oneFile, async (req, res) => {
    try {
      const { program, actor } = res.locals.results as Ctx;
      if (!req.file) { res.status(400).json({ error: 'Choose the file LinkedIn exported.', error_class: 'ValidationError' }); return; }
      let raw: unknown = {};
      try { raw = req.body?.picked ? JSON.parse(String(req.body.picked)) : {}; } catch { raw = null; }
      const picked = Picked.safeParse(raw);
      if (!picked.success) { res.status(400).json({ error: 'The chosen posts could not be read.', error_class: 'ValidationError' }); return; }
      const out = await importFile({ brandId: program.brand_id, file: req.file.buffer, picked: picked.data, enteredBy: actor.adminId ?? null });
      sendValidated(res, ImportOut, out, 'brand_results_import');
    } catch (err) { refuse(res, err, 'import'); }
  });

  router.post(`${base}/manual`, guard, async (req, res) => {
    try {
      const body = ManualIn.safeParse(req.body ?? {});
      if (!body.success) { res.status(400).json({ error: 'Numbers are whole and not negative.', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      const out = await manual({ brandId: ctx.program.brand_id, subject: { kind: body.data.kind, id: body.data.id }, numbers: body.data.numbers, enteredBy: ctx.actor.adminId ?? null });
      sendValidated(res, ManualOut, out, 'brand_results_manual');
    } catch (err) { refuse(res, err, 'manual'); }
  });

  router.patch(`${base}/posts/:id/tags`, guard, async (req, res) => {
    try {
      const id = ItemId.safeParse(req.params.id);
      const body = TagsIn.safeParse(req.body ?? {});
      if (!id.success || !body.success) { res.status(400).json({ error: 'Choose a kind, pillar or format from the lists.', error_class: 'ValidationError' }); return; }
      const ctx = await front(req, res);
      if (!ctx) return;
      sendValidated(res, TagsOut, await tags(ctx.program, id.data, body.data, ctx.actor.adminId ?? null), 'brand_results_tags');
    } catch (err) { refuse(res, err, 'tags'); }
  });

  return router;
}
