import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireParticipant } from '../../middlewares/participantAuth';
import { requestMagicLink } from '../../services/participantService';
import { schoolStudentFor } from '../../services/board/schoolAccess';
import { startSchoolSignIn, approveSchoolHandoff, exchangeSchoolCode } from '../../services/board/schoolHandoff';
import { logFailure } from '../campusRoutes';

/**
 * SYNAPSE School sign-in (SE1.1, CC-20261205-sch1): the portal's own magic link, handed to VS Code.
 *
 *   POST /api/board/school/signin/start      {email, state}  the portal magic-link email, for an ENTITLED student only. The
 *                                                             answer is the same for everyone (no account probing).
 *   POST /api/portal/synapse/handoff/:id     (portal session) the connect page approves the handoff and gets the one-time
 *                                                             code + the vscode:// link for THIS browser only.
 *   POST /api/board/school/signin/exchange   {state, code}   the board session.
 *
 * Mounted in boardRoutes.ts BEFORE requireBoard (none of these carries a board token yet). Rate limits are keyed per
 * email, per handoff and per state, never per IP: behind Cloudflare `req.ip` is the edge, so a per-IP limit would lock
 * out a whole classroom on one network. Failure: a thrown store or email error is a 503 with one sentence, logged with
 * its class; nothing is half-done (see schoolHandoff.ts).
 */
const router = Router();

/**
 * Break list B3 (SE1.8): an entitled email waits on the magic-link send before the reply, so without a floor the answer
 * is measurably slower for a real student than for a stranger. Every START_OK answer is held until at least floorMs
 * after the request arrived, so the common case looks the same. Residual (logged in the break list): a send slower
 * than the floor still shows. floorMs is an object field so the route test can shorten it.
 */
export const startTiming = { floorMs: 1500 };
export async function holdUntil(startedAt: number, floorMs: number, now = Date.now,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<void> {
  const wait = startedAt + floorMs - now();
  if (wait > 0) await sleep(wait);
}

const START_OK = { ok: true, message: 'If that email has a paid Accelerator account, a sign-in link is on its way. Open it on this computer.' };
const EXCHANGE_NO = 'That code is wrong or expired. Use the newest email, or start again from VS Code.';

const lower = (v: unknown) => String(v ?? '').trim().toLowerCase().slice(0, 320);
const limit = (max: number, key: (req: Request) => string, reason: string) => rateLimit({
  windowMs: 60 * 1000, max, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `${reason}:${key(req)}`,
  handler: (_req, res) => { res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.', reason }); },
});

const Start = z.object({ email: z.string().trim().toLowerCase().email().max(320), state: z.string().regex(/^[0-9a-f]{32,96}$/) }).strict();
const Exchange = z.object({ state: z.string().regex(/^[0-9a-f]{32,96}$/), code: z.string().trim().min(8).max(16) }).strict();
const HandoffId = z.string().uuid();

function unavailable(res: Response, event: string, err: unknown): void {
  logFailure(event, err);
  if (!res.headersSent) res.status(503).json({ error: 'Sign-in is not available just now. Try again in a minute.' });
}

router.post('/api/board/school/signin/start', limit(5, (req) => lower(req.body?.email), 'school_signin_start'), async (req, res) => {
  const startedAt = Date.now();
  const b = Start.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Type the email you use for the Colaberry portal.' }); return; }
  try {
    const out = await startSchoolSignIn(b.data.email, b.data.state, {
      isEntitled: async (e) => !!(await schoolStudentFor(e)),
      sendMagicLink: async (e, next) => (await requestMagicLink(e, next)).success,
    });
    if (out === 'failed') { unavailable(res, 'board_school_signin_link_not_sent', { name: 'UpstreamUnavailable', message: 'magic link not sent' }); return; }
    if (out === 'invalid') { res.status(400).json({ error: 'Type the email you use for the Colaberry portal.' }); return; }
    await holdUntil(startedAt, startTiming.floorMs);
    res.json(START_OK); // 'sent', 'refused' and 'throttled' are the same answer on purpose: nobody learns which emails exist
  } catch (err) { unavailable(res, 'board_school_signin_start_failed', err); }
});

/** Read-only impersonation ("view as member") never approves a sign-in: it would hand a staff viewer the student's board. */
function refuseReadOnly(req: Request, res: Response, next: NextFunction): void {
  if (req.participant?.read_only) { res.status(403).json({ error: 'Sign-in cannot be approved while viewing as a member.' }); return; }
  next();
}

router.post('/api/portal/synapse/handoff/:id', limit(10, (req) => String(req.params.id).slice(0, 64), 'school_handoff_approve'),
  requireParticipant, refuseReadOnly, async (req, res) => {
    const id = HandoffId.safeParse(req.params.id);
    if (!id.success) { res.status(404).json({ error: 'This sign-in link is not valid. Start again from VS Code.' }); return; }
    try {
      const out = await approveSchoolHandoff(id.data, req.participant!.email);
      if (!out) { res.status(410).json({ error: 'This sign-in link was already used or has expired. Start again from VS Code.' }); return; }
      res.set('Cache-Control', 'no-store');
      res.json({ code: out.code, vscodeUrl: `vscode://ali-local.tab-board/auth?code=${encodeURIComponent(out.code)}` });
    } catch (err) { unavailable(res, 'board_school_handoff_failed', err); }
  });

router.post('/api/board/school/signin/exchange', limit(10, (req) => String(req.body?.state ?? '').slice(0, 96), 'school_signin_exchange'), async (req, res) => {
  const b = Exchange.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: EXCHANGE_NO }); return; }
  try {
    const out = await exchangeSchoolCode(b.data.state, b.data.code);
    if (!out) { res.status(401).json({ error: EXCHANGE_NO }); return; }
    res.set('Cache-Control', 'no-store');
    res.json(out);
  } catch (err) { unavailable(res, 'board_school_signin_exchange_failed', err); }
});

export default router;
