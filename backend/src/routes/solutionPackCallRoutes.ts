import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { clientIpFrom } from '../services/marketing/clickClassification';
import { correlationIdOf, logConnect, withCorrelationId } from '../services/synapseConnect/connectLog';
import { clientKeyOf } from '../services/synapseConnect/connectScanner';
import { PACK_SLUG, type SolutionPackRow } from '../services/solutionPacks/packSchema';
import { placeCall, requestCode, type CallResult, type PackCallDeps } from '../services/solutionPacks/packCall/packCallService';
import { MAX_WRONG_CODES } from '../services/solutionPacks/packCall/packCallConfig';
import { sendValidated } from './campusRoutes';

/**
 * "Call me now" on a Solution Pack demo (SP1.10), mounted from solutionPackPublicRoutes.ts (so it lives under the
 * same /api/ali public router and the same ENABLE_SYNAPSE_CONNECT gate). With SOLUTION_PACK_CALLS_ENABLED off, or
 * Voice Studio unable to dial, or no Verify service, both answer 404.
 *
 *   POST /api/solutions/:slug/session/:id/call/code   { phone, consent: true } -> 202, a 6-digit code is texted
 *   POST /api/solutions/:slug/session/:id/call        { code }                 -> 202, our number calls them
 *
 * Every limit is server side (packCallStore.ts and the Voice Gateway); this limiter only stops a flood of requests
 * before they reach the database. Bodies are zod-checked (400); the service decides consent and the number's shape so
 * each refusal has its own reason. Errors carry a visitor sentence in `error` and a stable code in `error_class`.
 */
export const CALL_REQUESTS_PER_HOUR = 20;

const params = z.object({ slug: z.string().regex(PACK_SLUG), id: z.string().uuid() }).strict();
const codeBody = z.object({ phone: z.string().max(30), consent: z.boolean() }).strict();
const callBody = z.object({ code: z.string().max(12) }).strict();
const CodeResponse = z.object({ status: z.literal('code_sent'), expires_in_minutes: z.number().int() }).strict();
const CallResponse = z.object({ status: z.literal('calling'), outcome: z.enum(['accepted', 'unknown']) }).strict();

/** The sentence the visitor reads for each refusal. No em dashes, American spelling. */
export const CALL_MESSAGES: Record<string, string> = {
  NotAvailable: 'Calls are not available for this demo right now.',
  ValidationError: 'Enter a US mobile number, like 214 555 0123.',
  ConsentRequired: 'Tick the box to say we may call this number for the demo.',
  DemoNotStarted: 'Start the demo above first, then ask for a call.',
  NotVerified: 'Ask for a new code first. Codes expire after 10 minutes.',
  CallInProgress: 'We are already calling you. Answer your phone.',
  WrongCode: 'That code did not match. Check the text and try again.',
  TooManyAttempts: `That code was wrong ${MAX_WRONG_CODES} times. Ask for a new code.`,
  AlreadyCalled: 'This demo has already called you once. Reload the page to set up a new demo.',
  SessionLimit: 'That is a lot of codes for one demo. Try again in an hour.',
  IpLimit: 'Too many requests from this network. Try again later.',
  NumberLimit: 'That number has had enough demo calls today. Try again tomorrow.',
  DailyLimit: 'The demo line has had a busy day. Try again tomorrow.',
  NotNow: 'We cannot call that number right now.',
  ProviderUnavailable: 'The phone line is not answering right now. Try again in a few minutes.',
  CallFailed: 'The call did not go through. Try again in a few minutes.',
  VerifyRejected: 'We could not text that number. Check it and try again.',
};
const FALLBACK = 'Something went wrong. Try again in a few minutes.';

export interface CallRouterOptions {
  visible: (req: Request, res: Response, slug: string) => Promise<{ pack: SolutionPackRow; preview: boolean } | null>;
  fail: (res: Response, event: string, err: unknown, started: number) => void;
  calls: () => PackCallDeps;
}

function answer(res: Response, r: CallResult, schema: z.ZodTypeAny, event: string): void {
  if (r.status === 202) { res.status(202); sendValidated(res, schema, r.body, event); return; }
  const code = typeof r.body.error === 'string' ? r.body.error : 'UnknownError';
  const { error: _e, ...extra } = r.body;
  res.status(r.status).json({ error: CALL_MESSAGES[code] ?? FALLBACK, error_class: code, ...extra });
}

export function createSolutionPackCallRouter(o: CallRouterOptions): Router {
  const router = Router();
  const flood = rateLimit({ windowMs: 60 * 60 * 1000, max: CALL_REQUESTS_PER_HOUR, standardHeaders: true, legacyHeaders: false, message: { error: CALL_MESSAGES.IpLimit, error_class: 'IpLimit' } });
  const ipHash = (req: Request): string | null => clientKeyOf(clientIpFrom(req.headers as Record<string, unknown>, req.ip));

  router.post('/api/solutions/:slug/session/:id/call/code', flood, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const p = params.safeParse(req.params);
    const b = codeBody.safeParse(req.body);
    if (!p.success) { res.status(400).json({ error: 'Invalid link.', error_class: 'ValidationError' }); return; }
    if (!b.success) { answer(res, { status: 400, body: { error: 'ValidationError' } }, CodeResponse, 'solution_pack_call_code'); return; }
    try {
      const seen = await o.visible(req, res, p.data.slug);
      if (!seen) return;
      const r = await requestCode({ pack: seen.pack, sessionId: p.data.id, phone: b.data.phone, consent: b.data.consent, ipHash: ipHash(req), correlationId: correlationIdOf(res) }, o.calls());
      answer(res, r, CodeResponse, 'solution_pack_call_code');
      logConnect({ level: r.status < 400 ? 'info' : 'warn', event: 'solution_pack_call_code_answered', correlationId: correlationIdOf(res), outcome: r.status < 400 ? 'success' : 'partial',
        durationMs: Date.now() - started, context: { pack: seen.pack.slug, session_id: p.data.id, status: r.status } });
    } catch (err) { o.fail(res, 'solution_pack_call_code_failed', err, started); }
  });

  router.post('/api/solutions/:slug/session/:id/call', flood, withCorrelationId, async (req: Request, res: Response) => {
    const started = Date.now();
    const p = params.safeParse(req.params);
    const b = callBody.safeParse(req.body);
    if (!p.success) { res.status(400).json({ error: 'Invalid link.', error_class: 'ValidationError' }); return; }
    if (!b.success) { answer(res, { status: 400, body: { error: 'WrongCode' } }, CallResponse, 'solution_pack_call'); return; }
    try {
      const seen = await o.visible(req, res, p.data.slug);
      if (!seen) return;
      const r = await placeCall({ pack: seen.pack, sessionId: p.data.id, code: b.data.code, ipHash: ipHash(req), correlationId: correlationIdOf(res) }, o.calls());
      answer(res, r, CallResponse, 'solution_pack_call');
      logConnect({ level: r.status < 400 ? 'info' : 'warn', event: 'solution_pack_call_answered', correlationId: correlationIdOf(res), outcome: r.status < 400 ? 'success' : 'partial',
        durationMs: Date.now() - started, context: { pack: seen.pack.slug, session_id: p.data.id, status: r.status } });
    } catch (err) { o.fail(res, 'solution_pack_call_failed', err, started); }
  });

  return router;
}
