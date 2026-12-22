import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { resolveBoardIdentity, type BoardIdentity } from '../services/board/boardIdentity';
import { startSignIn, verifySignIn, sqlBoardSessionStore, verifyBoardToken } from '../services/board/boardSessionService';
import { sendBoardSignInCode } from '../services/board/boardCodeEmail';
import { govContractsFor } from '../services/board/boardGovService';
import { logFailure, sendValidated } from './campusRoutes';
import { fail } from './board/boardRouteKit';
import builderRoutes from './board/boardBuilderRoutes';
import govWorkRoutes from './board/boardGovRoutes';
import govAssignRoutes from './board/boardGovAssignRoutes';
import govWorkTabRoutes from './board/boardGovWorkTabRoutes'; // GV2.1: a contract's three gated work tabs
import govSectionRoutes from './board/boardGovSectionRoutes'; // GV2.2: the gov proposals lead's section
import govProjectRoutes from './board/boardGovProjectRoutes'; // GP2: one contract's full proposal record + From Basecamp
import govOnlineRoutes from './board/boardGovOnlineRoutes'; // GV3.2: gov Online now + messages
import { registerAudience } from '../services/board/onlineNow';
import { officeAudience } from '../services/board/officeAudience';
import { govAudience } from '../services/board/govOnlineAudience';
import govApprovalRoutes from './board/boardGovApprovalRoutes'; // GV2.3: the approval chain for one contract
import govAskRoutes from './board/boardGovAskRoutes'; // GP3: Ask, a question to the interns on the contract's Basecamp to-do
import govPagesRoutes from './board/boardGovPagesRoutes'; // GP5: the Needs summary (the Package Brief is /gov/:projectId/brief?view=package)
import govAwardRoutes from './board/boardGovAwardRoutes'; // GV3.4: result, Ali's award approval, delivery build
import queueRoutes from './board/boardQueueRoutes';
import grantReadyRoutes from './board/boardGrantReadyRoutes'; // CC-20261222-tmag: tool built -> confirm, grant, enable from SYNAPSE
import presenceRoutes from './board/boardPresenceRoutes';
import roleRoutes from './board/boardRoleRoutes'; // AB1.1-AB1.5: role tabs + capability approvals
import onlineRoutes from './board/boardOnlineRoutes'; // AB2.1: Online now + messages
import officeRoutes from './board/boardOfficeRoutes'; // WC1.1: the Work Connect office
import officeAgentRoutes from './board/boardOfficeAgentRoutes'; // WC1.3: the office AI agents (Cory, Maya)
import officeChannelRoutes from './board/boardOfficeChannelRoutes'; // WC2.2: office text channels as chat
import officeMemberRoutes from './board/boardOfficeMemberRoutes'; // WC3.2: owner maps a Discord member to a staff member
import buildRoutes from './board/boardBuildRoutes'; // AB3.2, AB4.1, AB4.3: pause, the manager's tool step, the hand-over
import onboardingRoutes from './board/boardOnboardingRoutes'; // 2026-12-03: staff onboarding card (approvers)
import trackRoutes from './board/boardTrackRoutes';
import downloadRoutes from './board/boardDownloadRoutes';
import briefRoutes from './board/boardBriefRoutes';
import eIntakeRoutes from './board/boardEIntakeRoutes'; // EI1.2: SYNAPSE E-Intake, Ali only
import gmailRoutes from './board/boardGmailRoutes'; // 2026-12-04: Gmail sign-in for shared Claude accounts
import basecampMineRoutes from './board/boardBasecampMineRoutes'; // CC-20261201-4x3a: staff Basecamp page (staff only)
import marketplaceRoutes from './board/boardMarketplaceRoutes'; // MK2.1: Marketplace Intake (approvers only)
import schoolAuthRoutes from './board/boardSchoolAuthRoutes'; // SE1.1: SYNAPSE School signs in like the website
import schoolPortalBridge, { bridgedFallThrough } from './board/boardSchoolPortalBridge'; // SE1.2: SYNAPSE School runs the portal's own routes
import schoolRoutes from './board/boardSchoolRoutes'; // SE1.3+: SYNAPSE School's own board routes (stories, setup, grid)
import schoolLibraryRoutes from './board/boardSchoolLibraryRoutes'; // SE1.6: SYNAPSE School Library (batch shares, Global requests)
import schoolSetupRoutes from './board/boardSchoolSetupRoutes'; // SE1.7: SYNAPSE School setup status + staff batch grid
import libraryRoutes, { libraryRateLimit } from './board/boardLibraryRoutes';
import libraryDecisionRoutes from './board/boardLibraryDecisionRoutes';
import { mountBrandContentBoard } from './admin/brandContentMount'; // BE2.1: the brand engine queue (flag-gated)
import libraryInstallRoutes from './board/boardLibraryInstallRoutes';

/**
 * The Tab Board API (/api/board/*): the VS Code extension staff, interns and Ali install. Mounted in server.ts ABOVE
 * adminRoutes with its own guard (a router below adminRoutes inherits stray requireAdmin guards and 401s board tokens).
 *
 *   POST /api/board/session/start     {email, state} -> a 6-digit code is emailed if the email is on Enterprise. Always the
 *                                     same answer, so nobody can probe which emails have accounts.     (rate limited, no auth)
 *   POST /api/board/session/verify    {email, code, state} -> {token, email, expiresAt}                (rate limited, no auth)
 *   POST /api/board/session/signout   revokes this board's session
 *   GET  /api/board/me                who you are, matched by email: sections, approver, your agent domains and gov projects
 *   GET  /api/board/gov               your Gov Contracts, one line each (membership-scoped, no money)
 *
 * There is no board request system. Requests and decisions go through the platform's EXISTING services (decision C), each
 * board route reproducing the gate the admin route applies today; see the builder, gov, queue and track routers.
 *
 * Sign-in needs nothing but the person's work email and the code sent to it: no browser, no portal page. Board tokens
 * carry role 'board', which requireAdmin and requireParticipant both refuse; web tokens are never accepted here.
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

const Email = z.string().trim().toLowerCase().email().max(320);
const StateStr = z.string().regex(/^[0-9a-f]{32,96}$/);
const Start = z.object({ email: Email, state: StateStr }).strict();
const Verify = z.object({ email: Email, code: z.string().regex(/^\d{6}$/), state: StateStr }).strict();
const MeOut = z.object({ email: z.string(), name: z.string(), known: z.boolean(), isApprover: z.boolean(), sections: z.array(z.string()),
  govMember: z.boolean(), govProjects: z.array(z.string()), agentDomains: z.array(z.string()), builtDomains: z.array(z.string()).optional(), govTeam: z.boolean().optional(), isGovDecider: z.boolean().optional(), isGovLead: z.boolean().optional(), staff: z.boolean().optional(),
  mgmtRole: z.string().nullable().optional(), // AB1.1: the role tab
  student: z.object({ enrollmentId: z.string(), cohortId: z.string().nullable(), activeProjectId: z.string().nullable() }).strict().optional() }).strict();
const GovOut = z.object({ scope: z.enum(['all', 'member', 'none']), contracts: z.array(z.object({
  key: z.string(), title: z.string(), agency: z.string().nullable(), stage: z.string(), closeDate: z.string().nullable(), daysLeft: z.number().nullable(),
  buildPct: z.number().nullable(), verified: z.number().nullable(), total: z.number().nullable(),
  interns: z.array(z.object({ name: z.string(), email: z.string().optional() }).strict()), deliveryProjectId: z.string().nullable(), updatedAt: z.string().nullable(),
}).strict()) }).strict();

const router = Router();

// SE1.2: a portal route that did not answer a bridged SYNAPSE School request stops here, before adminRoutes (see the bridge).
router.use(bridgedFallThrough);

// The public download (TB5.3): before sign-in and readiness, because installing the board comes first.
router.use(downloadRoutes);

router.post('/api/board/session/start', whenReady, limiter(5, 'signin_start'), async (req, res) => {
  const b = Start.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Type the email on your Enterprise account.' }); return; }
  try {
    const out = await startSignIn(b.data.email, b.data.state, async (e) => (await resolveBoardIdentity(e)).known, sendBoardSignInCode);
    if (out === 'throttled') { res.status(429).json({ error: 'A few codes were sent already. Use the newest one, or wait 10 minutes.' }); return; }
    if (out === 'failed') { logFailure('board_signin_code_not_sent', { name: 'UpstreamUnavailable', message: 'email not sent' }); res.status(503).json({ error: 'The code email could not be sent just now. Try again in a minute.' }); return; }
    // 'sent' and 'unknown' look the same from outside: nobody learns which emails have accounts.
    res.json({ ok: true, message: 'If that email is on Enterprise, a 6-digit code is on its way. It expires in 10 minutes.' });
  } catch (err) { fail(res, err, 'board_signin_start_failed'); }
});

router.post('/api/board/session/verify', whenReady, limiter(10, 'signin_verify'), async (req, res) => {
  const b = Verify.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Type the 6-digit code from the email.' }); return; }
  try {
    const out = await verifySignIn(b.data.email, b.data.code, b.data.state);
    if (!out) { res.status(401).json({ error: 'That code is wrong or expired. Check the newest email, or start again.' }); return; }
    res.json(out);
  } catch (err) { fail(res, err, 'board_signin_verify_failed'); }
});

// SYNAPSE School sign-in (SE1.1): the portal magic link handed to VS Code. Before requireBoard: none of it carries a board token.
router.use(schoolAuthRoutes);

// Everything below needs a board sign-in. (start and verify above have already answered for their own paths.)
router.use('/api/board', whenReady, requireBoard);
// SE1.2: first after sign-in, before anything else could read a request body, so a multipart upload reaches the portal intact.
router.use(schoolPortalBridge);
router.use(schoolRoutes);
router.use(schoolLibraryRoutes);
router.use(schoolSetupRoutes);

router.post('/api/board/session/signout', async (req, res) => {
  try { await sqlBoardSessionStore.revokeSession(req.board!.sessionId); res.json({ ok: true }); } catch (err) { fail(res, err, 'board_signout_failed'); }
});

router.get('/api/board/me', (req, res) => {
  const { sessionId: _s, ...who } = req.board!;
  sendValidated(res, MeOut, who, 'board_me');
});

router.get('/api/board/gov', async (req, res) => {
  try { sendValidated(res, GovOut, await govContractsFor(req.board!), 'board_gov'); } catch (err) { fail(res, err, 'board_gov_failed'); }
});

// Tool-standard G7: the per-minute Library limit, per board session, on the Library AND its tracker. It must come before
// trackRoutes (which serves /api/board/track/library/:versionId) and after requireBoard (it keys on req.board.sessionId).
router.use(['/api/board/library', '/api/board/track/library'], libraryRateLimit);
router.use(builderRoutes);
router.use(govOnlineRoutes);
// GV3.2 merge point: the shared Online now panel (AB2.1) also shows the gov team to each other (interns <-> Sharath, Ali).
registerAudience(govAudience);
// WC2.1: the Work Connect office: every employee sees every employee (staff with staff only; interns unchanged).
registerAudience(officeAudience);
router.use(govPagesRoutes); // GP5: before govWorkRoutes so /api/board/gov/needs-summary is never read as /:projectId (GV3.1's /gov/brief?kind= is removed: 404)
router.use(govAssignRoutes); // GV1.4: before govWorkRoutes so /api/board/gov/assign is never read as /:projectId
router.use(govWorkTabRoutes);
router.use(govApprovalRoutes);
router.use(govAwardRoutes); // GV3.4: before govWorkRoutes (its /api/board/gov/:projectId routes)
router.use(govSectionRoutes);
router.use(govProjectRoutes);
router.use(govAskRoutes);
router.use(govWorkRoutes);
router.use(queueRoutes);
router.use(grantReadyRoutes);
router.use(trackRoutes);
router.use(presenceRoutes);
router.use(roleRoutes);
router.use(onlineRoutes);
router.use(officeRoutes);
router.use(officeAgentRoutes);
router.use(officeChannelRoutes);
router.use(officeMemberRoutes);
router.use(buildRoutes);
router.use(onboardingRoutes);
router.use(briefRoutes);
router.use(eIntakeRoutes);
router.use(gmailRoutes);
router.use(basecampMineRoutes);
router.use(marketplaceRoutes);
mountBrandContentBoard(router); // BE2.1: Brand Content Engine approval queue, only while BRAND_CONTENT_ENGINE_ENABLED is on
// The Shared Library (LB2.4): after sign-in, before the error and 404 handlers. Its own readiness gives 503 for Library paths only.
// Decisions (LB2.5) come first, because the Library router ends with the Library's own 404.
router.use(libraryDecisionRoutes);
router.use(libraryInstallRoutes); // LB4.1: Add to mine (download, install-state reports, pull status)
router.use(libraryRoutes);

// A handler that threw (or called next(err)) ends here: logged, one safe sentence, nothing leaked.
router.use('/api/board', (err: unknown, _req: Request, res: Response, _next: NextFunction) => { fail(res, err, 'board_handler_failed'); });

// An unknown /api/board path ends here, so it never falls through into adminRoutes' guards.
router.use('/api/board', (_req, res) => { res.status(404).json({ error: 'No such board endpoint.' }); });

export default router;
