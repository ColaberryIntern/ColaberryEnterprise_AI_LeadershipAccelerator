import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { isAdminBearer } from '../middlewares/optionalAdminBearer';
import { clientIpFrom } from '../services/marketing/clickClassification';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { clientKeyOf } from '../services/synapseConnect/connectScanner';
import { sequelizeSessionStore, startOrResume, type SessionDeps } from '../services/synapseConnect/connectSessionService';
import { sequelizeLeadSourceStore } from '../services/synapseConnect/leadSourceStore';
import { HISTORY_ITEM, MAX_HISTORY, MAX_MESSAGE_CHARS, MAX_TURNS } from '../services/solutionPacks/packDemoPrompt';
import { defaultDemoDeps, demoSummary, demoTurn, startDemo, type DemoDeps } from '../services/solutionPacks/packDemo';
import { settingsFor, TRY_IT_BODY } from '../services/solutionPacks/packDemoSettings';
import { sequelizeDemoStore } from '../services/solutionPacks/packDemoStore';
import { SHARE_BODY, sharePackLead, type ShareDeps } from '../services/solutionPacks/packLead';
import { defaultPackDeps, packForVisitor, type PackDeps } from '../services/solutionPacks/packService';
import { PACK_SLUG } from '../services/solutionPacks/packSchema';
import { publicView, PublicPackView, samplePhone } from '../services/solutionPacks/packPublicView';
import type { SolutionPackRow } from '../services/solutionPacks/packSchema';
import { callsAvailable } from '../services/solutionPacks/packCall/packCallConfig';
import { productionPackCallDeps } from '../services/solutionPacks/packCall/packCallDeps';
import type { PackCallDeps } from '../services/solutionPacks/packCall/packCallService';
import { sendValidated } from './campusRoutes';
import { createSolutionPackCallRouter } from './solutionPackCallRoutes';

/**
 * Public Solution Pack routes (SP1.2) under /api/solutions, mounted inside the /api/ali public router, so with
 * ENABLE_SYNAPSE_CONNECT off none of them exists (404). Every limiter is path-scoped, never a bare router.use.
 *
 *   GET  /api/solutions/:slug?s=<code>&session=<id>   the pack's public view plus the visitor's Connect session
 *   POST /api/solutions/:slug/session/:id/start        the try-it form -> settings stored, site read (or reused)
 *   POST /api/solutions/:slug/session/:id/message      { history, message } -> one demo reply
 *   POST /api/solutions/:slug/session/:id/summary      { history } -> the ready-to-quote summary, on screen only
 *   POST /api/solutions/:slug/session/:id/share        { name, email, consent: true } -> a lead (optional)
 *   POST /api/solutions/:slug/session/:id/call/code    and  .../call   "Call me now" (SP1.10, solutionPackCallRoutes.ts)
 *
 * Only a 'live' pack exists publicly. A draft answers 404 to everyone except a signed-in admin (the bearer check the
 * card uses to mark a visit internal), who gets the draft as a preview, marked internal and noindex.
 * Sessions open exactly like GET /api/ali/card: the code's source, the admin internal flag, and the scanner filter.
 *
 * Limits: reads 120 a minute per IP; demo writes 20 a minute per IP and DEMO_GLOBAL_PER_MINUTE across everyone; starts
 * (each may read a website) SITE_STARTS_PER_HOUR per IP; plus the per-session turn cap, the daily model-call ceiling
 * and the daily site-read cap in packDemo.ts.
 */
export const SOLUTIONS_API_BASE = '/api/solutions';
export const READS_PER_MINUTE = 120;
export const DEMO_WRITES_PER_MINUTE = 20;
export const DEMO_GLOBAL_PER_MINUTE = 300;
export const SITE_STARTS_PER_HOUR = 10;

const limiter = (max: number, windowMs = 60 * 1000, global = false) => rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  ...(global ? { keyGenerator: () => 'solution-pack-demo-global' } : {}),
  message: { error: 'The demo is busy. Try again in a minute.' },
});

const slugParam = z.object({ slug: z.string().regex(PACK_SLUG) }).strict();
const sessionParams = z.object({ slug: z.string().regex(PACK_SLUG), id: z.string().uuid() }).strict();
const packQuery = z.object({ s: z.string().trim().max(32).optional(), session: z.string().trim().max(64).optional() }).strict();
const historyBody = z.array(HISTORY_ITEM).max(MAX_HISTORY);
const messageBody = z.object({ history: historyBody, message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }).strict();
const summaryBody = z.object({ history: historyBody.min(1) }).strict();
const shareBody = SHARE_BODY.extend({ business_name: z.string().trim().max(100).optional() }).strict();

const PackResponse = z.object({ session_id: z.string().uuid(), preview: z.boolean(), turns_max: z.number().int(), pack: PublicPackView }).strict();
const StartResponse = z.object({
  turns_max: z.number().int(), site_status: z.enum(['read', 'cached', 'failed', 'skipped', 'none']),
  office_hours: z.string().nullable(), office_hours_source: z.enum(['form', 'site']).nullable(),
}).strict();
const MessageResponse = z.object({ reply: z.string(), urgent: z.boolean(), turn: z.number().int(), turns_left: z.number().int(), ended: z.boolean() }).strict();
const SummaryResponse = z.object({
  summary: z.object({
    subject: z.string(), line: z.string().nullable(), line_label: z.string().nullable(),
    rows: z.array(z.object({ group: z.string(), key: z.string(), label: z.string(), required: z.boolean(), value: z.string().nullable() }).strict()),
    missing_required: z.array(z.string()), callback: z.string().nullable(), notes: z.string().nullable(), urgent: z.boolean(), complete: z.boolean(),
  }).strict(),
}).strict();
const ShareResponse = z.object({ shared: z.literal(true) }).strict();

const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';
const NOINDEX = 'noindex, nofollow';
const RELOAD = 'Reload the page to start again.';

export interface SolutionPackPublicDeps { packs?: PackDeps; sessions?: SessionDeps; demo?: DemoDeps; share?: ShareDeps; samplePhone?: string | null; calls?: PackCallDeps }

const defaultSessions = (): SessionDeps => ({ sessions: sequelizeSessionStore, sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' } });

export function createSolutionPackPublicRouter(deps: SolutionPackPublicDeps = {}): Router {
  const router = Router();
  const packs = deps.packs ?? defaultPackDeps;
  const sessions = deps.sessions ?? defaultSessions();
  let demo = deps.demo;
  const demoDeps = (): DemoDeps => (demo ??= defaultDemoDeps(sessions));
  const share: ShareDeps = deps.share ?? { sessions, sourceById: (id) => sessions.sources.store.findById(id), store: sequelizeDemoStore };
  const phone = deps.samplePhone !== undefined ? deps.samplePhone : samplePhone();
  let calls = deps.calls;
  const callDeps = (): PackCallDeps => (calls ??= productionPackCallDeps());
  const reads = limiter(READS_PER_MINUTE);
  const writes = [limiter(DEMO_WRITES_PER_MINUTE), limiter(DEMO_GLOBAL_PER_MINUTE, 60 * 1000, true)];
  const starts = limiter(SITE_STARTS_PER_HOUR, 60 * 60 * 1000);

  /** The pack this request may see, or null after answering 404 (unknown, or a draft for a non-admin). */
  async function visible(req: Request, res: Response, slug: string): Promise<{ pack: SolutionPackRow; preview: boolean } | null> {
    const pack = await packForVisitor(slug, isAdminBearer(req.headers.authorization), packs);
    res.setHeader('Cache-Control', 'private, no-store');
    if (!pack) {
      res.setHeader('X-Robots-Tag', NOINDEX);
      res.status(404).json({ error: 'This demo is not available.' });
      return null;
    }
    const preview = pack.status !== 'live';
    if (preview) res.setHeader('X-Robots-Tag', NOINDEX);
    return { pack, preview };
  }

  function fail(res: Response, event: string, err: unknown, started: number): void {
    logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure', durationMs: Date.now() - started,
      errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
    if (!res.headersSent) res.status(500).json({ error: 'Something went wrong. Try again.' });
  }

  const params = (req: Request, res: Response): z.infer<typeof sessionParams> | null => {
    const p = sessionParams.safeParse(req.params);
    if (!p.success) { res.status(400).json({ error: 'Invalid link.' }); return null; }
    return p.data;
  };

  router.get(`${SOLUTIONS_API_BASE}/:slug`, reads, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const p = slugParam.safeParse(req.params);
    const q = packQuery.safeParse(req.query);
    if (!p.success || !q.success) { res.status(400).json({ error: 'Invalid link.' }); return; }
    try {
      const seen = await visible(req, res, p.data.slug);
      if (!seen) return;
      const clientKey = clientKeyOf(clientIpFrom(req.headers as Record<string, unknown>, req.ip));
      const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
      const internal = seen.preview || isAdminBearer(req.headers.authorization);
      const { session, resumed, matched } = await startOrResume({ code: q.data.s, sessionId: q.data.session, correlationId, internal, clientKey, userAgent }, sessions);
      if (!resumed) {
        logConnect({ level: 'info', event: 'synapse_connect_session_started', correlationId, outcome: 'success',
          context: { session_id: session.id, field_lead_source_id: session.field_lead_source_id, code_matched: matched, internal, scanner: session.is_scanner, pack: seen.pack.slug } });
      }
      sendValidated(res, PackResponse, { session_id: session.id, preview: seen.preview, turns_max: MAX_TURNS, pack: publicView(seen.pack, phone, callsAvailable(callDeps().config())) }, 'solution_pack_served');
      logConnect({ level: 'info', event: 'solution_pack_served', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { pack: seen.pack.slug, resumed, preview: seen.preview } });
    } catch (err) { fail(res, 'solution_pack_serve_failed', err, started); }
  });

  router.post(`${SOLUTIONS_API_BASE}/:slug/session/:id/start`, ...writes, starts, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const p = params(req, res);
    if (!p) return;
    const b = TRY_IT_BODY.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Check the form: keep each answer short.' }); return; }
    try {
      const seen = await visible(req, res, p.slug);
      if (!seen) return;
      const settings = settingsFor(seen.pack, b.data);
      if (!settings.ok) { res.status(400).json({ error: settings.problem, missing: settings.missing }); return; }
      const r = await startDemo(seen.pack, p.id, settings.settings, correlationIdOf(res), demoDeps());
      if (r.status === 'no_session') { res.status(404).json({ error: RELOAD }); return; }
      const { status: _s, ...body } = r;
      sendValidated(res, StartResponse, body, 'solution_pack_demo_start');
    } catch (err) { fail(res, 'pack_demo_start_failed', err, started); }
  });

  router.post(`${SOLUTIONS_API_BASE}/:slug/session/:id/message`, ...writes, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const p = params(req, res);
    if (!p) return;
    const b = messageBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: `Keep each message under ${MAX_MESSAGE_CHARS} characters.` }); return; }
    try {
      const seen = await visible(req, res, p.slug);
      if (!seen) return;
      const r = await demoTurn(seen.pack, p.id, b.data, correlationIdOf(res), demoDeps());
      if (r.status === 'no_session' || r.status === 'not_started') { res.status(404).json({ error: RELOAD }); return; }
      if (r.status === 'ceiling') { res.status(503).json({ error: r.message, error_class: 'DailyCeilingReached' }); return; }
      if (r.status === 'unavailable') { res.status(503).json({ error: r.message, error_class: r.errorClass }); return; }
      if (r.status === 'turns_used') { sendValidated(res, MessageResponse, { reply: r.message, urgent: false, turn: MAX_TURNS, turns_left: 0, ended: true }, 'solution_pack_demo_message'); return; }
      sendValidated(res, MessageResponse, { reply: r.reply, urgent: r.urgent, turn: r.turn, turns_left: r.turns_left, ended: r.turns_left === 0 }, 'solution_pack_demo_message');
    } catch (err) { fail(res, 'pack_demo_message_failed', err, started); }
  });

  router.post(`${SOLUTIONS_API_BASE}/:slug/session/:id/summary`, ...writes, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const p = params(req, res);
    if (!p) return;
    const b = summaryBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Chat with the demo first.' }); return; }
    try {
      const seen = await visible(req, res, p.slug);
      if (!seen) return;
      const r = await demoSummary(seen.pack, p.id, b.data.history, correlationIdOf(res), demoDeps());
      if (r.status === 'no_session' || r.status === 'not_started') { res.status(404).json({ error: RELOAD }); return; }
      if (r.status === 'ceiling') { res.status(503).json({ error: r.message, error_class: 'DailyCeilingReached' }); return; }
      if (r.status === 'unavailable') { res.status(503).json({ error: r.message, error_class: r.errorClass }); return; }
      sendValidated(res, SummaryResponse, { summary: r.summary }, 'solution_pack_demo_summary');
    } catch (err) { fail(res, 'pack_demo_summary_failed', err, started); }
  });

  router.post(`${SOLUTIONS_API_BASE}/:slug/session/:id/share`, ...writes, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const p = params(req, res);
    if (!p) return;
    const b = shareBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Add your name and a valid email, and tick the consent line.' }); return; }
    try {
      const seen = await visible(req, res, p.slug);
      if (!seen) return;
      const { business_name, ...body } = b.data;
      const r = await sharePackLead(seen.pack, p.id, body, business_name ?? null, correlationId, share);
      if (r.status === 'no_session') { res.status(404).json({ error: RELOAD }); return; }
      if (r.status === 'refused') { res.status(400).json({ error: 'Check your name and email.' }); return; }
      logConnect({ level: 'info', event: 'pack_lead_shared', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: p.id, pack: seen.pack.slug, lead_id: r.leadId, replay: r.replay } });
      sendValidated(res, ShareResponse, { shared: true }, 'solution_pack_share');
    } catch (err) { fail(res, 'pack_lead_share_failed', err, started); }
  });

  // SP1.10: "Call me now" (code, then call), in its own router; same visibility rule and failure handling.
  router.use(createSolutionPackCallRouter({ visible, fail, calls: callDeps }));

  return router;
}
