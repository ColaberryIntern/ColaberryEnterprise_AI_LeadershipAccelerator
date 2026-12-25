import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { CARD_CONTENT, type CardContent } from '../services/synapseConnect/cardContent';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { startOrResume, type SessionDeps } from '../services/synapseConnect/connectSessionService';
import { sendValidated } from './campusRoutes';

/**
 * Public Synapse Connect routes under /api/ali (SC2.1, R0_DESIGN_NOTE.md section 12). Mounted through
 * mountSynapseConnect, so with the flag off none of them exists and the app answers 404. Each limiter is path-scoped,
 * never a bare router.use, so this router cannot throttle a route it does not own.
 *
 * GET /api/ali/card?s=<code>&session=<id>: the card's content plus the visitor's session. A known session id resumes;
 * otherwise a session opens on the code's source (unknown, switched off or missing: the printed-card default).
 * The response carries no source name or internal ids beyond the visitor's own session id.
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
    question: z.object({ title: z.string(), sub: z.string(), placeholder: z.string(), samples_label: z.string(), button: z.string() }).strict(),
    powered_by: z.string(),
  }).strict(),
}).strict();
export type CardResponseBody = { session_id: string; card: CardContent };

export interface AliPublicDeps { sessions?: SessionDeps; content?: CardContent }

export function createAliPublicRouter(deps: AliPublicDeps = {}): Router {
  const router = Router();
  const content = deps.content ?? CARD_CONTENT;

  router.get(`${ALI_PUBLIC_BASE}/card`, cardReadLimiter(), withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const q = cardQuery.safeParse(req.query);
    if (!q.success) { res.status(400).json({ error: 'Invalid card link.' }); return; }
    try {
      const { session, resumed, matched } = await startOrResume({ code: q.data.s, sessionId: q.data.session, correlationId }, deps.sessions);
      if (!resumed) {
        logConnect({
          level: 'info', event: 'synapse_connect_session_started', correlationId, outcome: 'success',
          context: { session_id: session.id, field_lead_source_id: session.field_lead_source_id, code_matched: matched },
        });
      }
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, CardResponse, { session_id: session.id, card: content }, 'synapse_connect_card');
      logConnect({ level: 'info', event: 'synapse_connect_card_served', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { resumed } });
    } catch (err) {
      logConnect({
        level: 'error', event: 'synapse_connect_card_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
        errorClass: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 200) },
      });
      res.status(500).json({ error: 'The card could not load. Try again.' });
    }
  });

  return router;
}
