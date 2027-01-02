import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { CARD_CONTENT, type CardContent } from '../services/synapseConnect/cardContent';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { sequelizeSessionStore, startOrResume, type SessionDeps } from '../services/synapseConnect/connectSessionService';
import { sequelizeLeadSourceStore } from '../services/synapseConnect/leadSourceStore';
import { createSolutionPackPublicRouter, type SolutionPackPublicDeps } from './solutionPackPublicRoutes';
import { packRedirectFor } from '../services/solutionPacks/packUrls';
import { sequelizePackStore } from '../services/solutionPacks/packStore';
import { CardPackOption, MAX_CARD_PACKS, readCardPackOptions } from '../services/solutionPacks/packCardOptions';
import { isAdminBearer } from '../middlewares/optionalAdminBearer';
import { clientKeyOf } from '../services/synapseConnect/connectScanner';
import { clientIpFrom } from '../services/marketing/clickClassification';
import { nextOpenHouse, type OpenHouseDeps } from '../services/synapseConnect/cardOpenHouse';
import { listCardStories, type StoryDeps } from '../services/synapseConnect/cardStories';
import { buildVCard, vcardConfigFromEnv, VCARD_CONTENT_TYPE, VCARD_FILENAME, type VCardConfig } from '../services/synapseConnect/cardVCard';
import { qrSvg } from '../services/synapseConnect/leadSourceService';
import { sendValidated } from './campusRoutes';
import { createAliExchangeRouter } from './aliExchangeRoutes';
import { createAliCardPhotoRouter, type CardPhotoDeps } from './aliCardPhotoRoutes';
import type { ExchangeDeps } from '../services/synapseConnect/cardExchange';
import { createAliSessionRouter } from './aliSessionRoutes';
import type { AnswerDeps } from '../services/synapseConnect/connectAnswerService';
import { createAliBlueprintRouter } from './aliBlueprintRoutes';
import { createAliPersonalCardRouter } from './aliPersonalCardRoutes';
import type { PersonalCardDeps } from '../services/synapseConnect/personalCardService';
import type { BlueprintDeps } from '../services/synapseConnect/connectBlueprint';
import { createAliEventRouter } from './aliEventRoutes';
import type { EventDeps } from '../services/synapseConnect/connectEvents';
import { createAliSignupRouter } from './aliSignupRoutes';
import type { SignupDeps } from '../services/synapseConnect/cardSignup';
import { createFlyerPublicRouter, type FlyerPublicDeps } from './flyerPublicRoutes';

/**
 * Public Synapse Connect routes under /api/ali (SC2.1, R0_DESIGN_NOTE.md section 12). Mounted through
 * mountSynapseConnect, so with the flag off none of them exists and the app answers 404. Each limiter is path-scoped,
 * never a bare router.use, so this router cannot throttle a route it does not own.
 *
 * GET /api/ali/card?s=<code>&session=<id>: the card's content plus the visitor's session. A known session id resumes;
 * otherwise a session opens on the code's source (unknown, switched off or missing: the printed-card default).
 * The response carries no source name or internal ids beyond the visitor's own session id.
 * SP2.1: it also carries solution_packs, the live Solution Packs in pack order (services/solutionPacks/packCardOptions.ts);
 * a failed or slow pack read answers [] with one synapse_connect_card_packs_failed warning, never a failed card.
 *
 * SC2.1a, the card's live content (each panel reads its own so the first screen never waits on them):
 * GET /api/ali/vcard: "Save", a vCard 3.0 built from the card identity plus config.
 * GET /api/ali/stories?industry=<slug>: published, approved Enterprise stories through the public case-study path,
 *   outside imports removed, consent-resolved, newest first; [] hides the panel's list.
 * GET /api/ali/open-house: the next Open House's date, time and format, or null. CCPP trouble (error, hang, nothing
 *   scheduled) answers 200 with null so the line hides; 500 only if this route's own response breaks its contract.
 *
 * SC2.2a: POST /api/ali/session/:id/exchange (routes/aliExchangeRoutes.ts), the visitor's details to one Lead.
 * SC3.5: POST /api/ali/session/:id/answer and /select (routes/aliSessionRoutes.ts), three opportunities and the figures.
 * SC4.4: POST /api/ali/session/:id/blueprint and GET /api/ali/b/:token (routes/aliBlueprintRoutes.ts), the saved link.
 * SC8.3: POST /api/ali/session/:id/signup (routes/aliSignupRoutes.ts), name and email to an account and one sign-in email.
 * FJ1: GET /api/flyer/:token and POST .../cards/:cardId/drop|skip (routes/flyerPublicRoutes.ts), the flyer tasker's job link.
 */
export const ALI_PUBLIC_BASE = '/api/ali';

/** Reads: a hall of phones on one conference IP (the previewRateLimiter shape, routes/leadRoutes.ts). One per router. */
export const CARD_READS_PER_MINUTE = 120;
const cardReadLimiter = () => rateLimit({
  windowMs: 60 * 1000,
  max: CARD_READS_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Try again in a minute.' },
});

const cardQuery = z.object({
  s: z.string().trim().max(32).optional(),
  session: z.string().trim().max(64).optional(),
}).strict();

const PanelAction = z.object({
  label: z.string(), primary: z.boolean(), href: z.string().optional(), interest: z.string().optional(),
}).strict();
const CardResponse = z.object({
  session_id: z.string().uuid(),
  card: z.object({
    identity: z.object({
      name: z.string(), initials: z.string(), role: z.string(), statement: z.string(), linkedin_url: z.string().url(), portrait_url: z.string().nullable(),
    }).strict(),
    status: z.string(),
    tiles_heading: z.string(),
    tiles: z.array(z.object({ key: z.string(), icon: z.string().regex(/^ri-[a-z0-9-]+$/), label: z.string(), hint: z.string() }).strict()).length(6),
    panels: z.object({
      fde: z.object({ title: z.string(), sub: z.string(), path: z.array(z.string()), actions: z.array(PanelAction) }).strict(),
      speak: z.object({ title: z.string(), sub: z.string(), formats: z.array(z.string()), talks: z.array(z.object({ title: z.string(), audience: z.string() }).strict()), actions: z.array(PanelAction) }).strict(),
      train: z.object({ title: z.string(), sub: z.string(), programs: z.array(z.string()), actions: z.array(PanelAction) }).strict(),
      built: z.object({ title: z.string(), sub: z.string(), actions: z.array(PanelAction) }).strict(),
      partner: z.object({ title: z.string(), sub: z.string(), kinds: z.array(z.string()), actions: z.array(PanelAction) }).strict(),
      exchange: z.object({ title: z.string(), sub: z.string() }).strict(),
    }).strict(),
    question: z.object({ title: z.string(), sub: z.string(), placeholder: z.string(), samples_label: z.string(),
      samples: z.array(z.object({ label: z.string().min(1), text: z.string().min(1) }).strict()), button: z.string() }).strict(),
    powered_by: z.string(),
  }).strict(),
  /** SP2.1: live Solution Packs, in pack order, shown as gold-star options above the opportunities. [] hides them. */
  solution_packs: z.array(CardPackOption).max(MAX_CARD_PACKS),
}).strict();
export type CardResponseBody = { session_id: string; card: CardContent; solution_packs: CardPackOption[] };
/** SP1.3: the code lands on a Solution Pack; the card page navigates there instead of rendering. */
const RedirectResponse = z.object({ redirect_to: z.string().regex(/^\/solutions\/[a-z0-9-]+(\?s=[a-z0-9]+)?$/) }).strict();

const storiesQuery = z.object({
  industry: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/).optional(),
}).strict();
const StoriesResponse = z.object({
  stories: z.array(z.object({
    slug: z.string(), title: z.string().min(1), standfirst: z.string().nullable(), organization_label: z.string().nullable(),
    industry: z.string().nullable(), url: z.string().url(),
  }).strict()).max(6),
}).strict();
const OpenHouseResponse = z.object({
  open_house: z.object({ date_label: z.string(), time_label: z.string(), format_label: z.string().nullable() }).strict().nullable(),
}).strict();

const failClass = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

/**
 * The code on the QR Ali shows from his phone (/ali/qr). There is no field source with this code yet, so those visits
 * fall back to the default source (the printed card) with code_matched false in the session log; a standing
 * "Shown from my phone" source can claim the code later without changing the QR.
 */
export const PHONE_QR_CODE = 'phone';
/** The code on the QR a visitor opens from "Share my QR code" on /ali (GET /api/ali/qr?for=share); same fallback. */
export const SHARE_QR_CODE = 'share';
const qrQuery = z.object({ for: z.literal('share').optional() }).strict();

export interface AliPublicDeps {
  sessions?: SessionDeps; content?: CardContent; stories?: StoryDeps; openHouse?: OpenHouseDeps; vcard?: VCardConfig;
  exchange?: ExchangeDeps; cardPhoto?: CardPhotoDeps; answers?: AnswerDeps; blueprint?: BlueprintDeps; events?: EventDeps; signup?: SignupDeps;
  personal?: PersonalCardDeps; solutionPacks?: SolutionPackPublicDeps; flyer?: FlyerPublicDeps;
}

export function createAliPublicRouter(deps: AliPublicDeps = {}): Router {
  const router = Router();
  const content = deps.content ?? CARD_CONTENT;
  const sessionDeps: SessionDeps = deps.sessions ?? { sessions: sequelizeSessionStore, sources: { store: sequelizeLeadSourceStore, now: () => new Date(), code: () => '' } };
  const packStore = deps.solutionPacks?.packs?.store ?? sequelizePackStore;

  router.get(`${ALI_PUBLIC_BASE}/card`, cardReadLimiter(), withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const q = cardQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Invalid card link.' }); return; }
    try {
      // An admin signed in on this browser (the shared api client sends the bearer) marks the visit internal. Any other
      // token, or none, is an outside visit: never a 401 here, and the token is never logged.
      const internal = isAdminBearer(req.headers.authorization);
      // SP1.3: a code that belongs to a Solution Pack lands on the pack's try-it page. No card session is opened here:
      // the pack page opens its own, on the same code, so the visit is counted once.
      const redirect = await packRedirectFor(q.data.s, sessionDeps.sources, packStore, internal);
      if (redirect) {
        res.setHeader('Cache-Control', 'private, no-store');
        sendValidated(res, RedirectResponse, { redirect_to: redirect }, 'synapse_connect_card_redirect');
        logConnect({ level: 'info', event: 'synapse_connect_card_redirected', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { to: redirect } });
        return;
      }
      // Scanner detection (connectScanner.ts): the real client is the leftmost X-Forwarded-For entry (Cloudflare ->
      // nginx -> Express, trust proxy 1), HMAC'd at once so the IP itself goes no further than this line.
      const clientKey = clientKeyOf(clientIpFrom(req.headers as Record<string, unknown>, req.ip));
      const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
      // SP2.1: the live packs are read alongside the session; a failed read hides them and the card loads as before.
      const [{ session, resumed, matched }, packs] = await Promise.all([
        startOrResume({ code: q.data.s, sessionId: q.data.session, correlationId, internal, clientKey, userAgent }, sessionDeps),
        readCardPackOptions(packStore),
      ]);
      if (!resumed) {
        logConnect({
          level: 'info', event: 'synapse_connect_session_started', correlationId, outcome: 'success',
          context: { session_id: session.id, field_lead_source_id: session.field_lead_source_id, code_matched: matched, internal, scanner: session.is_scanner },
        });
      }
      if (!packs.ok) {
        logConnect({ level: 'warn', event: 'synapse_connect_card_packs_failed', correlationId, outcome: 'partial', errorClass: packs.errorClass, context: { session_id: session.id } });
      }
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, CardResponse, { session_id: session.id, card: content, solution_packs: packs.options }, 'synapse_connect_card');
      logConnect({ level: 'info', event: 'synapse_connect_card_served', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { resumed, internal, packs: packs.options.length } });
    } catch (err) {
      logConnect({
        level: 'error', event: 'synapse_connect_card_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
        errorClass: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 200) },
      });
      res.status(500).json({ error: 'The card could not load. Try again.' });
    }
  });

  router.get(`${ALI_PUBLIC_BASE}/vcard`, cardReadLimiter(), withCorrelationId, (_req: Request, res: Response) => {
    const correlationId = correlationIdOf(res);
    res.setHeader('Content-Type', VCARD_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${VCARD_FILENAME}"`);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(buildVCard(deps.vcard ?? vcardConfigFromEnv(), content));
    logConnect({ level: 'info', event: 'synapse_connect_vcard_served', correlationId, outcome: 'success' });
  });

  /**
   * The QR for /ali/qr: an SVG that encodes only <site>/ali?s=phone (no name, no session, nothing private).
   * ?for=share encodes <site>/ali?s=share instead (the visitor's "Share my QR code"); any other query is refused.
   */
  router.get(`${ALI_PUBLIC_BASE}/qr`, cardReadLimiter(), withCorrelationId, async (req: Request, res: Response) => {
    const correlationId = correlationIdOf(res);
    const q = qrQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Invalid QR link.' }); return; }
    try {
      const svg = await qrSvg(q.data.for === 'share' ? SHARE_QR_CODE : PHONE_QR_CODE);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.type('image/svg+xml').status(200).send(svg);
      logConnect({ level: 'info', event: 'synapse_connect_qr_served', correlationId, outcome: 'success', context: { for: q.data.for ?? 'phone' } });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_qr_failed', correlationId, outcome: 'failure', errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
      res.status(500).json({ error: 'The QR code could not load. Try again.' });
    }
  });

  router.get(`${ALI_PUBLIC_BASE}/stories`, cardReadLimiter(), withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const q = storiesQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Invalid industry.' }); return; }
    try {
      const stories = await listCardStories(q.data.industry ?? null, deps.stories);
      res.setHeader('Cache-Control', 'public, max-age=300');
      sendValidated(res, StoriesResponse, { stories }, 'synapse_connect_stories');
      logConnect({ level: 'info', event: 'synapse_connect_stories_served', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { count: stories.length, industry: q.data.industry ?? null } });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_stories_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started, errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
      res.status(500).json({ error: 'Stories could not load. Try again.' });
    }
  });

  router.get(`${ALI_PUBLIC_BASE}/open-house`, cardReadLimiter(), withCorrelationId, async (_req: Request, res: Response) => {
    const correlationId = correlationIdOf(res);
    // nextOpenHouse never throws; the try is for sendValidated, which throws on a contract violation outside production.
    // Without it that rejection would leave the request unanswered.
    try {
      const open_house = await nextOpenHouse(correlationId, deps.openHouse);
      res.setHeader('Cache-Control', 'public, max-age=300');
      sendValidated(res, OpenHouseResponse, { open_house }, 'synapse_connect_open_house');
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_open_house_failed', correlationId, outcome: 'failure', errorClass: failClass(err), context: { message: (err as Error)?.message?.slice(0, 200) } });
      if (!res.headersSent) res.status(500).json({ error: 'The Open House date could not load.' });
    }
  });

  // Path-scoped routes only (no bare middleware), so this cannot touch any other path.
  router.use(createAliExchangeRouter(ALI_PUBLIC_BASE, deps.exchange));
  router.use(createAliCardPhotoRouter(ALI_PUBLIC_BASE, deps.cardPhoto));
  router.use(createAliSessionRouter(ALI_PUBLIC_BASE, deps.answers));
  router.use(createAliBlueprintRouter(ALI_PUBLIC_BASE, deps.blueprint));
  router.use(createAliPersonalCardRouter(ALI_PUBLIC_BASE, deps.personal));
  router.use(createAliEventRouter(ALI_PUBLIC_BASE, deps.events));
  router.use(createAliSignupRouter(ALI_PUBLIC_BASE, deps.signup));
  // SP1.2: the Solution Pack try-it pages (/api/solutions/...), behind the same flag-gated mount.
  router.use(createSolutionPackPublicRouter({ sessions: sessionDeps, ...deps.solutionPacks }));
  // FJ1: the flyer tasker's job link (/api/flyer/:token...), behind the same Synapse Connect flag.
  router.use(createFlyerPublicRouter(deps.flyer));

  return router;
}
