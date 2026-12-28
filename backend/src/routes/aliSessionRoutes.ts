import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import {
  answerSession, OPPORTUNITY_CARD, SELECT_BODY, selectOpportunity, type AnswerDeps,
} from '../services/synapseConnect/connectAnswerService';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { MAX_ANSWER_CHARS } from '../services/synapseConnect/expressMatcher';
import { sendValidated } from './campusRoutes';

/**
 * POST /api/ali/session/:id/answer and /select (SC3.5). Mounted inside createAliPublicRouter, so the Synapse Connect
 * flag governs them (off: the routes do not exist).
 *
 * answer: { answer } in; the visitor's profile (industry, size, place) and exactly three opportunities out, each tagged
 *   "You mentioned this" or "Common in your industry", with the card range. The same answer twice returns the same three.
 * select: { key, inputs? } in; the chosen opportunity's workforce (AI roles, outputs, the decisions people keep) and the
 *   figures from returnModel for the four inputs, or the library's starting numbers when inputs are left out.
 *
 * Limits (R0_DESIGN_NOTE.md section 12; Connect's own, since leadRoutes.ts keeps its limiters private):
 * - 20 per minute per IP plus session id, per route: a visitor editing their answer is never blocked, a script on one
 *   session is.
 * - 60 per minute per IP across both routes and all sessions (the ingestRateLimiter shape): a new session cannot be
 *   minted to get around the first limit. The session limiter runs first so one visitor cannot use up a room's ceiling.
 * - Model calls: at most 3 per session (connectAnswerService), and the daily cap (expressAnalyzer).
 * OPEN, as for exchange: behind Cloudflare, req.ip may be the edge rather than the visitor.
 *
 * Answers: 200; 400 a malformed body (field names only, never the values); 404 unknown session; 409 select before an
 * answer; 422 a key the session was not offered; 429 over a limit; 500 a plain message with the error class logged.
 */
export const ANSWERS_PER_SESSION_MINUTE = 20;
export const SESSION_ROUTES_PER_IP_MINUTE = 60;

const TOO_MANY = { error: 'Too many requests. Try again in a minute.' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const sessionKey = (req: Request): string => String(req.params.id ?? '').slice(0, 64).toLowerCase();

const perSession = (route: string) => rateLimit({
  windowMs: 60 * 1000, max: ANSWERS_PER_SESSION_MINUTE, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${route}:${ip(req)}:${sessionKey(req)}`, message: TOO_MANY,
});

const ANSWER_BODY = z.object({ answer: z.string().trim().min(1).max(MAX_ANSWER_CHARS) }).strict();

const AnswerResponse = z.object({
  profile: z.object({ industry_id: z.string(), industry_name: z.string().nullable(), size: z.string().nullable(), place: z.string().nullable() }).strict(),
  opportunities: z.array(OPPORTUNITY_CARD).length(3),
}).strict();

const figures = z.object({
  hoursAll: z.number(), current: z.number(), recovered: z.number(), remaining: z.number(), hours: z.number(), workdays: z.number(), perWeek: z.number(),
}).strict();
const SelectResponse = z.object({
  selected: z.object({
    key: z.string(), title: z.string(), unit: z.string(), blurb: z.string(), incoming: z.string(),
    ai_roles: z.array(z.string()).length(4), ai_verbs: z.array(z.string()).length(4), outputs: z.array(z.string()).length(4),
    human_gates: z.array(z.string()).length(2),
    inputs: z.object({ perWeek: z.number(), minutesEach: z.number(), hourlyRate: z.number(), recovery: z.number() }).strict(),
    figures,
  }).strict(),
}).strict();

const fieldsOf = (issues: { path: PropertyKey[] }[]): string[] => [...new Set(issues.map((i) => String(i.path[0] ?? 'body')))].sort();
const errorClassOf = (err: unknown): string => (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError';

export function createAliSessionRouter(base: string, deps?: AnswerDeps): Router {
  const router = Router();
  // One ceiling shared by both routes, so answer and select together stay inside 60 a minute per IP.
  const ipCeiling = rateLimit({
    windowMs: 60 * 1000, max: SESSION_ROUTES_PER_IP_MINUTE, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `session-ip:${ip(req)}`, message: TOO_MANY,
  });

  router.post(`${base}/session/:id/answer`, perSession('answer'), ipCeiling, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const body = ANSWER_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = fieldsOf(body.error.issues);
      logConnect({ level: 'warn', event: 'synapse_connect_answer_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: 'Tell us a little about what takes up your team\'s time.', fields });
      return;
    }
    try {
      const result = await answerSession(sessionKey(req), body.data.answer, correlationId, deps);
      if (result.status === 'no_session') {
        logConnect({ level: 'warn', event: 'synapse_connect_answer_no_session', correlationId, outcome: 'failure', errorClass: 'NotFound' });
        res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
        return;
      }
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, AnswerResponse, { profile: result.profile, opportunities: result.opportunities }, 'synapse_connect_answer');
      logConnect({
        level: 'info', event: 'synapse_connect_session_answered', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: sessionKey(req), replay: result.replay, analyzer: result.analyzer, session_capped: result.sessionCapped, industry_id: result.profile.industry_id },
      });
    } catch (err) {
      // No error message in the log: a database error can quote the visitor's answer back. The class is enough to triage.
      logConnect({ level: 'error', event: 'synapse_connect_answer_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started, errorClass: errorClassOf(err) });
      if (!res.headersSent) res.status(500).json({ error: 'That did not go through. Try again.' });
    }
  });

  router.post(`${base}/session/:id/select`, perSession('select'), ipCeiling, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const correlationId = correlationIdOf(res);
    const body = SELECT_BODY.safeParse(req.body);
    if (!body.success) {
      const fields = fieldsOf(body.error.issues);
      logConnect({ level: 'warn', event: 'synapse_connect_select_invalid', correlationId, outcome: 'failure', errorClass: 'ValidationError', context: { fields } });
      res.status(400).json({ error: 'Check the numbers and try again.', fields });
      return;
    }
    try {
      const result = await selectOpportunity(sessionKey(req), body.data, deps);
      if (result.status !== 'ok') {
        logConnect({ level: 'warn', event: 'synapse_connect_select_refused', correlationId, outcome: 'failure', errorClass: result.status === 'no_session' ? 'NotFound' : 'ValidationError', context: { reason: result.status } });
      }
      if (result.status === 'no_session') {
        res.status(404).json({ error: 'This visit has ended. Reload the card and try again.' });
        return;
      }
      if (result.status === 'no_answer') {
        res.status(409).json({ error: 'Answer the question first.' });
        return;
      }
      if (result.status === 'not_offered') {
        res.status(422).json({ error: 'Pick one of the three opportunities shown.' });
        return;
      }
      res.setHeader('Cache-Control', 'private, no-store');
      sendValidated(res, SelectResponse, { selected: result.selected }, 'synapse_connect_select');
      logConnect({
        level: 'info', event: 'synapse_connect_opportunity_selected', correlationId, outcome: 'success', durationMs: Date.now() - started,
        context: { session_id: sessionKey(req), key: result.selected.key, custom_inputs: body.data.inputs !== undefined },
      });
    } catch (err) {
      logConnect({ level: 'error', event: 'synapse_connect_select_failed', correlationId, outcome: 'failure', durationMs: Date.now() - started, errorClass: errorClassOf(err) });
      if (!res.headersSent) res.status(500).json({ error: 'That did not go through. Try again.' });
    }
  });

  return router;
}
