import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { SIGNUP_BODY, submitSignup, type SignupDeps } from '../services/synapseConnect/cardSignup';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { EXCHANGE_PER_IP_HOUR, EXCHANGE_PER_SESSION, EXCHANGE_SESSION_WINDOW_MS } from './aliExchangeRoutes';
import { sendValidated } from './campusRoutes';

/**
 * POST /api/ali/session/:id/signup (SC8.3, R5_DESIGN_NOTE.md D1): "Create my account" on the card. Mounted inside
 * createAliPublicRouter, so the Synapse Connect flag governs it (off: 404).
 *
 * Limits: Exchange's numbers (5 per 15 minutes per IP plus visit, 60 per hour per IP), counted separately from Exchange
 * so one does not use up the other. Same req.ip caveat as Exchange (behind Cloudflare it may be an edge node).
 *
 * Answers: 200 { sent: true } (the check-your-email state; never a lead or account id); 400 bad body (field names only)
 * or a bridge refusal; 404 unknown visit; 429 over a limit; 502 the account or the email did not go through (the
 * visitor taps again; both retries are safe); 500 a plain message, the error class logged.
 */
const TOO_MANY = { error: 'Too many submissions. Please try again in a few minutes.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();

const sessionLimiter = () => rateLimit({
  windowMs: EXCHANGE_SESSION_WINDOW_MS, max: EXCHANGE_PER_SESSION, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `signup:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
});
const ipCeiling = () => rateLimit({
  windowMs: 60 * 60 * 1000, max: EXCHANGE_PER_IP_HOUR, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `signup-ip:${ip(req)}`, message: TOO_MANY,
});

const SignupResponse = z.object({ sent: z.literal(true) }).strict();

export const SIGNUP_ERRORS = {
  refused: 'Check your details and try again.',
  account_failed: 'That did not go through. Try again.',
  email_failed: 'We could not send the email. Try again.',
  failed: 'That did not go through. Try again.',
} as const;

export function createAliSignupRouter(base: string, deps?: SignupDeps): Router {
  const router = Router();

  router.post(`${base}/session/:id/signup`, sessionLimiter(), ipCeiling(), withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const body = SIGNUP_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = [...new Set(body.error.issues.map((i) => String(i.path[0] ?? 'body')))].sort();
      logConnect({ level: 'warn', event: 'synapse_connect_signup_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: fields.includes('email') ? 'Check your email address.' : SIGNUP_ERRORS.refused, fields });
      return;
    }
    try {
      const result = await submitSignup(sessionKey(req), body.data, correlationId, deps);
      if (result.status === 'no_session') {
        logConnect({ level: 'warn', event: 'synapse_connect_signup_no_session', correlationId, outcome: 'failure', errorClass: 'NotFound' });
        res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
        return;
      }
      if (result.status === 'refused') { res.status(400).json({ error: SIGNUP_ERRORS.refused }); return; }
      if (result.status === 'account_failed' || result.status === 'email_failed') {
        res.status(502).json({ error: SIGNUP_ERRORS[result.status] });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      sendValidated(res, SignupResponse, { sent: true }, 'synapse_connect_signup');
      logConnect({
        level: 'info', event: 'synapse_connect_signup_sent', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: sessionKey(req), lead_id: result.leadId, lead_outcome: result.outcome },
      });
    } catch (err) {
      logConnect({
        level: 'error', event: 'synapse_connect_signup_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started,
        errorClass: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 200) },
      });
      if (!res.headersSent) res.status(500).json({ error: SIGNUP_ERRORS.failed });
    }
  });

  return router;
}
