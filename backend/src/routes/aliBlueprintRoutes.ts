import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import {
  BLUEPRINT_BODY, blueprintPath, defaultBlueprintDeps, readBlueprint, saveBlueprint, type BlueprintDeps,
} from '../services/synapseConnect/connectBlueprint';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { sendValidated } from './campusRoutes';

/**
 * Get my AI Blueprint (SC4.4). Mounted inside createAliPublicRouter, so the Synapse Connect flag governs both routes.
 *
 * POST /api/ali/session/:id/blueprint { key, inputs?, name?, email? }: saves the blueprint to a private link and, with
 *   an email, makes the visitor a Lead and emails the link (connectBlueprint.ts). Lead-creating, so it takes the
 *   exchange limits (R0_DESIGN_NOTE.md section 12): 5 per 15 minutes per IP plus session, 60 an hour per IP.
 *   Answers 200 { path, expires_at, email: none | sent | not_sent }; 400 a malformed body (field names only); 404 unknown
 *   session; 409 no answer yet; 422 a key the session was not offered; 429; 500 a plain message, the class logged.
 * GET /api/ali/b/:token: the saved blueprint, or 404 for an unknown, lapsed or malformed token (the page then shows
 *   the standard card). 120 a minute per IP, the card's read limit.
 *
 * Both answer with X-Robots-Tag noindex and Cache-Control private, no-store: a saved blueprint is one visitor's page.
 * nginx carries the same header on the /ali/b/ page itself (nginx.conf, pinned by aliBlueprint.nginx.test.ts).
 */
export const BLUEPRINT_PER_SESSION = 5;
export const BLUEPRINT_SESSION_WINDOW_MS = 15 * 60 * 1000;
export const BLUEPRINT_PER_IP_HOUR = 60;
export const BLUEPRINT_READS_PER_MINUTE = 120;
export const NOINDEX = 'noindex, nofollow';

const TOO_MANY = { error: 'Too many requests. Please try again in a few minutes.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();

const figures = z.object({
  hoursAll: z.number(), current: z.number(), recovered: z.number(), remaining: z.number(), hours: z.number(), workdays: z.number(), perWeek: z.number(),
}).strict();
const SaveResponse = z.object({ path: z.string().regex(/^\/ali\/b\/[A-Za-z0-9_-]{32}$/), expires_at: z.string(), email: z.enum(['none', 'sent', 'not_sent']) }).strict();
const ReadResponse = z.object({
  blueprint: z.object({
    industry_name: z.string().nullable(),
    expires_at: z.string(),
    selected: z.object({
      key: z.string(), title: z.string(), unit: z.string(), blurb: z.string(), incoming: z.string(),
      ai_roles: z.array(z.string()).length(4), ai_verbs: z.array(z.string()).length(4), outputs: z.array(z.string()).length(4),
      human_gates: z.array(z.string()).length(2),
      inputs: z.object({ perWeek: z.number(), minutesEach: z.number(), hourlyRate: z.number(), recovery: z.number() }).strict(),
      figures,
    }).strict(),
  }).strict(),
}).strict();

const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';
const privatePage = (res: Response): void => {
  res.setHeader('X-Robots-Tag', NOINDEX);
  res.setHeader('Cache-Control', 'private, no-store');
};

const REFUSED = {
  no_session: [404, 'This visit has ended. Reload the card and try again.', 'NotFound'],
  no_answer: [409, 'Answer the question first.', 'ValidationError'],
  not_offered: [422, 'Pick one of the three opportunities shown.', 'ValidationError'],
} as const;

export function createAliBlueprintRouter(base: string, given?: BlueprintDeps): Router {
  const router = Router();
  const deps = given ?? defaultBlueprintDeps();
  const sessionLimiter = rateLimit({
    windowMs: BLUEPRINT_SESSION_WINDOW_MS, max: BLUEPRINT_PER_SESSION, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `blueprint:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
  });
  const ipCeiling = rateLimit({
    windowMs: 60 * 60 * 1000, max: BLUEPRINT_PER_IP_HOUR, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `blueprint-ip:${ip(req)}`, message: TOO_MANY,
  });
  const readLimiter = rateLimit({
    windowMs: 60 * 1000, max: BLUEPRINT_READS_PER_MINUTE, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `blueprint-read:${ip(req)}`, message: TOO_MANY,
  });

  router.post(`${base}/session/:id/blueprint`, sessionLimiter, ipCeiling, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    privatePage(res);
    const body = BLUEPRINT_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = [...new Set(body.error.issues.map((i) => String(i.path[0] ?? 'body')))].sort();
      logConnect({ level: 'warn', event: 'synapse_connect_blueprint_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: fields.includes('email') ? 'Check your email address.' : fields.includes('name') ? 'Add your name to send the email.' : 'Check your details and try again.', fields });
      return;
    }
    try {
      const result = await saveBlueprint(sessionKey(req), body.data, correlationId, deps);
      if (result.status !== 'saved') {
        const [code, message, errorClass] = REFUSED[result.status];
        logConnect({ level: 'warn', event: 'synapse_connect_blueprint_refused', correlationId, outcome: 'failure', errorClass, context: { reason: result.status } });
        res.status(code).json({ error: message });
        return;
      }
      sendValidated(res, SaveResponse, { path: blueprintPath(result.token), expires_at: result.expiresAt.toISOString(), email: result.email }, 'synapse_connect_blueprint');
      logConnect({ level: 'info', event: 'synapse_connect_blueprint_answered', correlationId, outcome: 'success', durationMs: Date.now() - started, context: { email: result.email } });
    } catch (err) {
      // No message in the log: a database error can quote the visitor's email back. The class is enough to triage.
      logConnect({ level: 'error', event: 'synapse_connect_blueprint_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started, errorClass: errorClassOf(err) });
      if (!res.headersSent) res.status(500).json({ error: 'That did not go through. Try again.' });
    }
  });

  router.get(`${base}/b/:token`, readLimiter, withCorrelationId, async (req: Request, res: Response) => {
    const correlationId = correlationIdOf(res);
    privatePage(res);
    try {
      const saved = await readBlueprint(String(req.params.token ?? ''), deps);
      if (!saved) {
        logConnect({ level: 'info', event: 'synapse_connect_blueprint_link_missing', correlationId, outcome: 'partial' });
        res.status(404).json({ error: 'This link has ended.' });
        return;
      }
      sendValidated(res, ReadResponse, {
        blueprint: { industry_name: saved.industryName, expires_at: saved.expiresAt.toISOString(), selected: saved.selected },
      }, 'synapse_connect_blueprint_read');
      logConnect({ level: 'info', event: 'synapse_connect_blueprint_viewed', correlationId, outcome: 'success', context: { key: saved.selected.key } });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_blueprint_read_failed', correlationId, outcome: 'failure', errorClass: errorClassOf(err) });
      if (!res.headersSent) res.status(500).json({ error: 'The blueprint could not load. Try again.' });
    }
  });

  return router;
}
