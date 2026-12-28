import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { defaultEventDeps, EVENTS_BODY, recordTaps, type EventDeps } from '../services/synapseConnect/connectEvents';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { sendValidated } from './campusRoutes';

/**
 * POST /api/ali/session/:id/events (SC8.2, R5_DESIGN_NOTE.md D3). Mounted inside createAliPublicRouter, so the
 * Synapse Connect flag governs it (off: the route does not exist and the card's taps go nowhere).
 *
 * Body: { taps: [{ seq, name, target? }] }, 1 to 50 taps; names from TAP_NAMES; a target is a key, never text.
 * Answers: 200 { accepted, dropped } (also past the 2,000-a-visit cap, where the extra taps are dropped and logged once);
 * 400 a malformed body (field names only); 404 unknown visit; 429 over a limit; 500 a plain message, error class logged.
 *
 * Limits are this route's own (never the answer routes' ceiling, so a burst of taps cannot block a visitor's answer):
 * 30 batches a minute per IP plus visit (the card sends at most one every 3 seconds) and 300 a minute per IP across visits.
 * OPEN, as for the other card routes: behind Cloudflare, req.ip may be the edge rather than the visitor.
 */
export const EVENT_BATCHES_PER_SESSION_MINUTE = 30;
export const EVENT_BATCHES_PER_IP_MINUTE = 300;

const TOO_MANY = { error: 'Too many requests. Try again in a minute.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();
const fieldsOf = (issues: { path: PropertyKey[] }[]): string[] => [...new Set(issues.map((i) => String(i.path[0] ?? 'body')))].sort();
const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

const EventsResponse = z.object({ accepted: z.number().int().min(0), dropped: z.number().int().min(0) }).strict();

export function createAliEventRouter(base: string, given?: EventDeps): Router {
  const router = Router();
  const deps = given ?? defaultEventDeps();
  const perSession = rateLimit({
    windowMs: 60 * 1000, max: EVENT_BATCHES_PER_SESSION_MINUTE, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `events:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
  });
  const ipCeiling = rateLimit({
    windowMs: 60 * 1000, max: EVENT_BATCHES_PER_IP_MINUTE, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `events-ip:${ip(req)}`, message: TOO_MANY,
  });

  router.post(`${base}/session/:id/events`, perSession, ipCeiling, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const body = EVENTS_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = fieldsOf(body.error.issues);
      logConnect({ level: 'warn', event: 'synapse_connect_events_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: 'These taps could not be recorded.', fields });
      return;
    }
    try {
      const result = await recordTaps(String(req.params.id), body.data, correlationId, deps);
      if (result.status === 'no_session') {
        res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
        return;
      }
      res.set('Cache-Control', 'private, no-store');
      sendValidated(res, EventsResponse, { accepted: result.accepted, dropped: result.dropped }, 'synapse_connect_events');
      logConnect({
        level: 'info', event: 'synapse_connect_events_recorded', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: sessionKey(req), accepted: result.accepted, dropped: result.dropped, batch: body.data.taps.length },
      });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_events_failed', correlationId, outcome: 'failure', errorClass: errorClassOf(err), durationMs: Date.now() - started });
      if (!res.headersSent) res.status(500).json({ error: 'These taps could not be recorded.' });
    }
  });

  return router;
}
