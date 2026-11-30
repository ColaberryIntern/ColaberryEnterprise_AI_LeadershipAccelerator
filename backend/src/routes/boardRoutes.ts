import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env';
import { resolveBoardIdentity, type BoardIdentity } from '../services/board/boardIdentity';
import { exchangeHandoffCode, mintHandoffCode, sqlBoardSessionStore, verifyBoardToken } from '../services/board/boardSessionService';
import { BoardRequestError, KINDS, ACTIONS, createRequest, decideRequest, getRequest, listRequests, requestSections } from '../services/board/boardRequestService';
import { govContractsFor } from '../services/board/boardGovService';
import { logFailure, sendValidated } from './campusRoutes';

/**
 * The Tab Board API (/api/board/*): the VS Code extension staff, interns and Ali install. Mounted in server.ts ABOVE
 * adminRoutes with its own guard (a router below adminRoutes inherits stray requireAdmin guards and 401s board tokens).
 *
 *   POST /api/board/session/handoff   web token (portal participant or admin) + {state} -> one-time {code}
 *   POST /api/board/session/exchange  {code, state} -> {token, email, expiresAt}             (rate limited, no auth)
 *   POST /api/board/session/signout   revokes this board's session
 *   GET  /api/board/me                who you are, matched by email: sections, approver, what you can ask about
 *   GET  /api/board/gov               your Gov Contracts, one line each (membership-scoped, no money)
 *   POST /api/board/requests          ask Ali for something (idempotent per client key; 5 a day)
 *   GET  /api/board/requests          ?scope=mine (default) | queue (approver only)
 *   GET  /api/board/requests/:id      yours, or any for the approver
 *   POST /api/board/requests/:id/decision   approver only: approve | send_back | reject | reply
 *
 * Board tokens carry role 'board', which requireAdmin and requireParticipant both refuse; web tokens are refused here
 * except on /session/handoff. A read-only "View as" token can never mint a board sign-in.
 */
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { board?: BoardIdentity & { sessionId: string } } }
}

let ready = false;
/** Set by boot once the board's tables exist; until then every board call is a 503, never a half-working answer. */
export function setBoardReady(v: boolean): void { ready = v; }

const limiter = (max: number, reason: string) => rateLimit({ windowMs: 60 * 1000, max, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => { res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.', reason }); } });

const bearer = (req: Request): string | null => {
  const h = req.headers.authorization;
  return h && h.startsWith('Bearer ') ? h.slice(7) : null;
};

function fail(res: Response, err: unknown, event: string): void {
  if (err instanceof BoardRequestError) { res.status(err.status).json({ error: err.message }); return; }
  logFailure(event, err);
  res.status(500).json({ error: 'The board could not do that just now. Try again in a minute.' });
}

function whenReady(_req: Request, res: Response, next: NextFunction): void {
  if (!ready) { res.status(503).json({ error: 'The board is starting up. Try again in a minute.' }); return; }
  next();
}

export async function requireBoard(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = bearer(req);
  if (!token) { res.status(401).json({ error: 'Sign in to Enterprise from the board.' }); return; }
  try {
    const s = await verifyBoardToken(token);
    if (!s) { res.status(401).json({ error: 'Your board sign-in ended. Sign in again.' }); return; }
    req.board = { ...(await resolveBoardIdentity(s.email)), sessionId: s.sessionId };
    next();
  } catch (err) { fail(res, err, 'board_auth_failed'); }
}

/** The web sign-in that may mint a board code: a portal participant (not read-only) or an admin login. */
export function webEmail(token: string | null): string | null {
  if (!token) return null;
  try {
    const p: any = jwt.verify(token, env.jwtSecret);
    if (!p || typeof p.email !== 'string') return null;
    if (p.role === 'participant' && !p.read_only && !p.impersonated_by) return p.email.toLowerCase();
    if (p.role === 'admin' || p.role === 'super_admin') return p.email.toLowerCase();
    return null;
  } catch { return null; }
}

const State = z.object({ state: z.string().regex(/^[0-9a-f]{32,96}$/) }).strict();
const Exchange = z.object({ code: z.string().regex(/^[0-9a-f]{64}$/), state: z.string().regex(/^[0-9a-f]{32,96}$/) }).strict();
const NewReq = z.object({
  clientKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  section: z.string().regex(/^[a-z_]{2,64}$/),
  kind: z.enum(KINDS),
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(4000),
  recordRef: z.object({ type: z.literal('gov_contract'), key: z.string().min(1).max(200) }).strict().optional(),
}).strict();
const Decision = z.object({ action: z.enum(Object.keys(ACTIONS) as [keyof typeof ACTIONS, ...Array<keyof typeof ACTIONS>]), note: z.string().max(4000).optional() }).strict();
const Scope = z.object({ scope: z.enum(['mine', 'queue']).default('mine') }).strict();
const Id = z.string().uuid();

const RequestOut = z.object({
  id: z.string(), requester_email: z.string(), requester_name: z.string().nullable(), section: z.string(), kind: z.enum(KINDS),
  title: z.string(), body: z.string(), record_ref: z.unknown(), context: z.unknown(), status: z.enum(['open', 'approved', 'sent_back', 'rejected', 'answered']),
  decided_by_email: z.string().nullable(), decided_at: z.union([z.string(), z.date()]).nullable(), decision_note: z.string().nullable(),
  created_at: z.union([z.string(), z.date()]), updated_at: z.union([z.string(), z.date()]),
});
const MeOut = z.object({ email: z.string(), name: z.string(), known: z.boolean(), isApprover: z.boolean(), sections: z.array(z.string()),
  govMember: z.boolean(), canAskAbout: z.array(z.string()) }).strict();
const GovOut = z.object({ scope: z.enum(['all', 'member', 'none']), contracts: z.array(z.object({
  key: z.string(), title: z.string(), agency: z.string().nullable(), stage: z.string(), closeDate: z.string().nullable(), daysLeft: z.number().nullable(),
  buildPct: z.number().nullable(), verified: z.number().nullable(), total: z.number().nullable(),
  interns: z.array(z.object({ name: z.string(), email: z.string().optional() }).strict()), deliveryProjectId: z.string().nullable(), updatedAt: z.string().nullable(),
}).strict()) }).strict();

const router = Router();

router.post('/api/board/session/handoff', whenReady, limiter(10, 'handoff'), async (req, res) => {
  const email = webEmail(bearer(req));
  if (!email) { res.status(401).json({ error: 'Sign in to the portal first, then connect your board.' }); return; }
  const b = State.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'This connect link is not from your board. Start again from the board.' }); return; }
  try { res.json({ code: await mintHandoffCode(email, b.data.state) }); } catch (err) { fail(res, err, 'board_handoff_failed'); }
});

router.post('/api/board/session/exchange', whenReady, limiter(20, 'exchange'), async (req, res) => {
  const b = Exchange.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'That sign-in did not come from Enterprise.' }); return; }
  try {
    const out = await exchangeHandoffCode(b.data.code, b.data.state);
    if (!out) { res.status(401).json({ error: 'That sign-in expired or was already used. Sign in again from the board.' }); return; }
    res.json(out);
  } catch (err) { fail(res, err, 'board_exchange_failed'); }
});

// Everything below needs a board sign-in. (handoff and exchange above have already answered for their own paths.)
router.use('/api/board', whenReady, requireBoard);

router.post('/api/board/session/signout', async (req, res) => {
  try { await sqlBoardSessionStore.revokeSession(req.board!.sessionId); res.json({ ok: true }); } catch (err) { fail(res, err, 'board_signout_failed'); }
});

router.get('/api/board/me', (req, res) => {
  const { sessionId: _s, ...who } = req.board!;
  sendValidated(res, MeOut, { ...who, canAskAbout: requestSections(who) }, 'board_me');
});

router.get('/api/board/gov', async (req, res) => {
  try { sendValidated(res, GovOut, await govContractsFor(req.board!), 'board_gov'); } catch (err) { fail(res, err, 'board_gov_failed'); }
});

router.post('/api/board/requests', limiter(20, 'requests'), async (req, res) => {
  const b = NewReq.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'A request needs a title (3-200 characters), what you need, a section and a kind.' }); return; }
  try {
    const who = req.board!;
    let context: unknown = null;
    if (b.data.recordRef) { // the record must be one this person can see; it rides along so Ali's review tab understands it
      const gov = await govContractsFor(who);
      const line = gov.contracts.find((c) => c.key === b.data.recordRef!.key);
      if (!line) { res.status(403).json({ error: 'You can only attach a contract you can see.' }); return; }
      context = { gov_contract: line };
    }
    const r = await createRequest(who, { ...b.data, context });
    res.status(201); sendValidated(res, RequestOut, r as never, 'board_request_created');
  } catch (err) { fail(res, err, 'board_request_create_failed'); }
});

router.get('/api/board/requests', async (req, res) => {
  const q = Scope.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: 'scope is mine or queue.' }); return; }
  try { sendValidated(res, z.object({ requests: z.array(RequestOut) }), { requests: (await listRequests(req.board!, q.data.scope)) as never }, 'board_requests'); }
  catch (err) { fail(res, err, 'board_requests_failed'); }
});

router.get('/api/board/requests/:id', async (req, res) => {
  if (!Id.safeParse(req.params.id).success) { res.status(404).json({ error: 'No such request.' }); return; }
  try { sendValidated(res, RequestOut, (await getRequest(req.board!, req.params.id)) as never, 'board_request'); } catch (err) { fail(res, err, 'board_request_failed'); }
});

router.post('/api/board/requests/:id/decision', async (req, res) => {
  if (!Id.safeParse(req.params.id).success) { res.status(404).json({ error: 'No such request.' }); return; }
  const b = Decision.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'The decision is approve, send_back, reject or reply.' }); return; }
  try { sendValidated(res, RequestOut, (await decideRequest(req.board!, req.params.id, b.data.action, b.data.note ?? null)) as never, 'board_request_decided'); }
  catch (err) { fail(res, err, 'board_request_decide_failed'); }
});

// An unknown /api/board path ends here, so it never falls through into adminRoutes' guards.
router.use('/api/board', (_req, res) => { res.status(404).json({ error: 'No such board endpoint.' }); });

export default router;
