import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { EXCHANGE_BODY, submitExchange, type ExchangeDeps } from '../services/synapseConnect/cardExchange';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { sendValidated } from './campusRoutes';

/**
 * POST /api/ali/session/:id/exchange (SC2.2a): the visitor shares their details from the card; the bridge turns them
 * into one Lead. Mounted inside createAliPublicRouter, so the Synapse Connect flag governs it (off: 404).
 *
 * Limits (kit NF-3, R0_DESIGN_NOTE.md section 12): they apply to this one lead-creating route and count every call to it,
 * including ones that fail validation (the safer choice: a stream of bad bodies is throttled too).
 * OPEN (decision for Ali before the SC2.5 deploy): `req.ip` here is what Express sees after `trust proxy` 1. Behind
 * Cloudflare -> nginx that is probably the Cloudflare edge, not the visitor (middlewares/authFailureLog.ts), so the
 * per-IP ceiling may be shared by everyone on one edge. leadRateLimiter has the same behavior today.
 * - 5 per 15 minutes per IP plus session id: the leadRateLimiter strictness per person, without one conference Wi-Fi
 *   address blocking the whole room.
 * - 60 per hour per IP across all sessions: a new session cannot be minted to get around the first limit.
 * The session limiter runs first, so one visitor hammering their own session does not use up the room's ceiling.
 *
 * Answers: 200 { shared: true } (no lead id: the visitor never sees internal ids); 400 bad body (field names only,
 * never the values); 404 unknown session; 429 over a limit; 500 a plain message, the error class logged.
 */
export const EXCHANGE_PER_SESSION = 5;
export const EXCHANGE_SESSION_WINDOW_MS = 15 * 60 * 1000;
export const EXCHANGE_PER_IP_HOUR = 60;

const TOO_MANY = { error: 'Too many submissions. Please try again in a few minutes.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();

const sessionLimiter = () => rateLimit({
  windowMs: EXCHANGE_SESSION_WINDOW_MS, max: EXCHANGE_PER_SESSION, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `exchange:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
});
const ipCeiling = () => rateLimit({
  windowMs: 60 * 60 * 1000, max: EXCHANGE_PER_IP_HOUR, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `exchange-ip:${ip(req)}`, message: TOO_MANY,
});

const ExchangeResponse = z.object({ shared: z.literal(true) }).strict();

export function createAliExchangeRouter(base: string, deps?: ExchangeDeps): Router {
  const router = Router();

  router.post(`${base}/session/:id/exchange`, sessionLimiter(), ipCeiling(), withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const body = EXCHANGE_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = [...new Set(body.error.issues.map((i) => String(i.path[0] ?? 'body')))].sort();
      logConnect({ level: 'warn', event: 'synapse_connect_exchange_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: fields.includes('email') ? 'Check your email address.' : 'Check your details and try again.', fields });
      return;
    }
    try {
      const result = await submitExchange(sessionKey(req), body.data, correlationId, deps);
      if (result.status === 'no_session') {
        logConnect({ level: 'warn', event: 'synapse_connect_exchange_no_session', correlationId, outcome: 'failure', errorClass: 'NotFound' });
        res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
        return;
      }
      if (result.status === 'refused') {
        res.status(400).json({ error: 'Check your details and try again.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      sendValidated(res, ExchangeResponse, { shared: true }, 'synapse_connect_exchange');
      logConnect({
        level: 'info', event: 'synapse_connect_exchange_shared', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: sessionKey(req), lead_id: result.leadId, lead_outcome: result.outcome, interests: body.data.interests, updates: body.data.updates },
      });
    } catch (err) {
      logConnect({
        level: 'error', event: 'synapse_connect_exchange_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
        errorClass: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 200) },
      });
      if (!res.headersSent) res.status(500).json({ error: 'Your details did not send. Try again.' });
    }
  });

  return router;
}
