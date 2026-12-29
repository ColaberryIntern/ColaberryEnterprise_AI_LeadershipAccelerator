import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import {
  defaultPersonalCardDeps, readPersonalCard, setPersonalCardShare, type PersonalCardDeps,
} from '../services/synapseConnect/personalCardService';
import { NOINDEX } from './aliBlueprintRoutes';
import { sendValidated } from './campusRoutes';

/**
 * The personalized card a contact opens (SC6.5). Mounted inside createAliPublicRouter, so the Synapse Connect flag
 * governs it with the rest of /api/ali.
 *
 * GET  /api/ali/p/:token          the card, the sharing switch, the expiry and the blueprint for each opportunity; 404 for
 *                                 an unknown, malformed, unsent or lapsed token (the page then shows the standard card).
 * POST /api/ali/p/:token/sharing  { share: boolean } sets the switch; answers { share }; 404 as above; 400 a bad body.
 *
 * Both answer with X-Robots-Tag noindex and Cache-Control private, no-store (one contact's page); nginx carries the same
 * header on the /ali/p/ page (nginx.conf, pinned by aliPersonalCard.nginx.test.ts). Limits: 120 reads a minute per IP
 * (the card's read limit), 30 switch changes per 15 minutes per IP.
 */
export const PERSONAL_READS_PER_MINUTE = 120;
export const PERSONAL_SWITCH_PER_WINDOW = 30;
const TOO_MANY = { error: 'Too many requests. Please try again in a few minutes.' };
const GONE = { error: 'This card is no longer available.', error_class: 'NotFound' };
const ip = (req: Request): string => ipKeyGenerator(req.ip ?? '');
const privatePage = (res: Response): void => { res.setHeader('X-Robots-Tag', NOINDEX); res.setHeader('Cache-Control', 'private, no-store'); };

const ShareBody = z.object({ share: z.boolean() }).strict();
const Blueprint = z.object({
  key: z.string(), title: z.string(), unit: z.string(), blurb: z.string(), incoming: z.string(),
  ai_roles: z.array(z.string()), ai_verbs: z.array(z.string()), outputs: z.array(z.string()), human_gates: z.array(z.string()),
  inputs: z.object({ perWeek: z.number(), minutesEach: z.number(), hourlyRate: z.number(), recovery: z.number() }).strict(),
  figures: z.object({ hoursAll: z.number(), current: z.number(), recovered: z.number(), remaining: z.number(), hours: z.number(), workdays: z.number(), perWeek: z.number() }).strict(),
}).strict();
/**
 * Strict, and checked fail-closed in every environment (not through sendValidated, which only logs in production): a
 * field the stored payload gains that this schema does not declare answers 500 instead of reaching the contact.
 */
const ReadResponse = z.object({
  card: z.object({
    firstName: z.string().nullable(), greeting: z.string(), intro: z.string(), company: z.string().nullable(), metAt: z.string().nullable(),
    industryName: z.string().nullable(),
    opportunities: z.array(z.object({ key: z.string(), title: z.string(), blurb: z.string(), tag: z.string() }).strict()),
    moreWays: z.array(z.object({ offering: z.string(), label: z.string(), reason: z.string().nullable() }).strict()),
    preparedBy: z.string(),
  }).strict(),
  share: z.boolean(), expires_at: z.string(), blueprints: z.array(Blueprint),
}).strict();
const ShareResponse = z.object({ share: z.boolean() }).strict();

function fail(res: Response, event: string, err: unknown): void {
  logConnect({ level: 'error', event, correlationId: correlationIdOf(res), outcome: 'failure',
    errorClass: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError' });
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

export function createAliPersonalCardRouter(base: string, given?: PersonalCardDeps): Router {
  const router = Router();
  const deps = given ?? defaultPersonalCardDeps();
  const readLimiter = rateLimit({ windowMs: 60 * 1000, max: PERSONAL_READS_PER_MINUTE, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `personal-read:${ip(req)}`, message: TOO_MANY });
  const switchLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: PERSONAL_SWITCH_PER_WINDOW, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req) => `personal-switch:${ip(req)}`, message: TOO_MANY });

  router.get(`${base}/p/:token`, readLimiter, withCorrelationId, async (req: Request, res: Response) => {
    privatePage(res);
    try {
      const view = await readPersonalCard(String(req.params.token ?? ''), deps);
      if (!view) { res.status(404).json(GONE); return; }
      const checked = ReadResponse.safeParse(view);
      if (!checked.success) {
        logConnect({ level: 'error', event: 'synapse_connect_personal_card_contract_violation', correlationId: correlationIdOf(res),
          outcome: 'failure', errorClass: 'ContractViolation', context: { issues: checked.error.issues.length } });
        res.status(500).json({ error: 'Something went wrong. Please try again.' });
        return;
      }
      res.json(checked.data);
    } catch (err) { fail(res, 'synapse_connect_personal_card_failed', err); }
  });

  router.post(`${base}/p/:token/sharing`, switchLimiter, withCorrelationId, async (req: Request, res: Response) => {
    privatePage(res);
    const b = ShareBody.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Choose on or off.', error_class: 'ValidationError' }); return; }
    try {
      const share = await setPersonalCardShare(String(req.params.token ?? ''), b.data.share, deps);
      if (share === null) { res.status(404).json(GONE); return; }
      logConnect({ level: 'info', event: 'synapse_connect_personal_share_set', correlationId: correlationIdOf(res), outcome: 'success', context: { share } });
      sendValidated(res, ShareResponse, { share }, 'synapse_connect_personal_share');
    } catch (err) { fail(res, 'synapse_connect_personal_share_failed', err); }
  });

  return router;
}
