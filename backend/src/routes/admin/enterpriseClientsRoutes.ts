/**
 * Admin, Enterprise clients (W32, Phase 5): every "Book a demo pilot" intake from form to
 * signed, and the steps a person takes on it.
 *
 *     "manage the client until they become an actual customer and then they get their own
 *      project"  (Ali, 2026-11-20)
 *
 * Reads are the list and one client. Writes are the deliberate actions in
 * enterpriseIntakeActions (send the options email, draft and send the proposal, mark signed
 * or lost). Nothing here sends anything by itself.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity, requireAdmin } from '../../middlewares/authMiddleware';
import EnterpriseIntake from '../../models/EnterpriseIntake';
import { clientDemoView } from '../../services/enterpriseIntake/enterpriseIntakeDemo';
import { clientDetail, clientSummary } from '../../services/enterpriseIntake/enterpriseClientDetail';
import { ENGAGEMENTS, EngagementRefused, setEngagement } from '../../services/enterpriseIntake/enterpriseEngagement';
import {
  ActionRefused,
  draftProposal,
  markLost,
  markSigned,
  sendOptionsEmail,
  sendProposal,
} from '../../services/enterpriseIntake/enterpriseIntakeActions';

const router = Router();

/**
 * Ali, 2026-11-20: "proposals Ali only". Sending a proposal and marking a client signed (which
 * opens their Basecamp project) are Ali's alone; every other step stays open to admins. Runs after
 * requireAdmin, which verified the token and set req.admin. "Ali" is the repo's one definition of
 * it: ali@colaberry.com or the owner role (super_admin).
 */
function requireAli(req: Request, res: Response, next: NextFunction): void {
  if (isCoryAuthorizedIdentity(req.admin)) return next();
  res.status(403).json({ error: 'Only Ali can send a proposal or mark a client signed.' });
}
const BASE = '/api/admin/enterprise-clients';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get(BASE, requireAdmin, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = await EnterpriseIntake.findAll({ order: [['created_at', 'DESC']], limit: 500 });
    res.json({ clients: rows.map(clientSummary) });
  } catch (err) {
    next(err);
  }
});

router.get(`${BASE}/:id`, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!UUID.test(String(req.params.id))) return res.status(404).json({ error: 'No such client' });
    const i = await EnterpriseIntake.findByPk(String(req.params.id));
    if (!i) return res.status(404).json({ error: 'No such client' });
    // Signed 12-hour demo links: minted on this read, never stored, never cached.
    const demo = await clientDemoView(i);
    const detail = await clientDetail(i);
    res.set('Cache-Control', 'no-store');
    res.json({ client: { ...detail, demo } });
  } catch (err) {
    next(err);
  }
});

/**
 * EI2.1: see the client's screen, read only (the student "View as" token, for the company's owner login).
 * POST because it mints a token; 409 with a sentence when there is no account or owner yet. Never cached.
 */
router.post(`${BASE}/:id/view-as`, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!UUID.test(String(req.params.id))) return res.status(404).json({ error: 'No such client' });
    const i = await EnterpriseIntake.findByPk(String(req.params.id));
    if (!i) return res.status(404).json({ error: 'No such client' });
    const { clientViewAsUrl } = await import('../../services/enterpriseIntake/enterpriseClientViewAs');
    const admin = req.admin as { email?: string; sub?: string } | undefined;
    const v = await clientViewAsUrl(i, String(admin?.email || admin?.sub || 'admin'));
    res.set('Cache-Control', 'no-store');
    if (!v.ok) return res.status(409).json({ error: v.message, reason: v.reason });
    res.json({ url: v.url });
  } catch (err) {
    next(err);
  }
});

const messageSchema = z.object({ subject: z.string().trim().min(1).max(255), body: z.string().trim().min(1).max(10000) });
const lostSchema = z.object({ reason: z.string().trim().max(500).default('') });

/** One shape for every action: 200 with the result, or the refusal's status and its reason. */
const act =
  (fn: (id: string, body: unknown) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!UUID.test(String(req.params.id))) return res.status(404).json({ error: 'No such client' });
      res.json({ ok: true, result: await fn(String(req.params.id), req.body) });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: 'The subject and the message are both needed' });
      if (err instanceof ActionRefused) return res.status(err.status).json({ error: err.message });
      next(err);
    }
  };

router.post(`${BASE}/:id/options-email`, requireAdmin, act((id, b) => {
  const m = messageSchema.parse(b);
  return sendOptionsEmail(id, m.subject, m.body);
}));
router.post(`${BASE}/:id/proposal/draft`, requireAdmin, act((id) => draftProposal(id)));
router.post(`${BASE}/:id/proposal/send`, requireAdmin, requireAli, act((id, b) => {
  const m = messageSchema.parse(b);
  return sendProposal(id, m.subject, m.body);
}));
router.post(`${BASE}/:id/signed`, requireAdmin, requireAli, act((id) => markSigned(id)));
router.post(`${BASE}/:id/lost`, requireAdmin, act((id, b) => markLost(id, lostSchema.parse(b || {}).reason)));
/** Research again (dossier, brief, options), e.g. after a re-extraction. Sends nothing to the client. */
router.post(`${BASE}/:id/research/rerun`, requireAdmin, act(async (id) => {
  const { rerunResearch } = await import('../../services/enterpriseIntake/companyDossierStore');
  const r = await rerunResearch(id);
  if (r === 'missing') throw new ActionRefused('No such client', 404);
  if (r === 'not_interviewed') throw new ActionRefused('The interview is not finished, so there is nothing to research yet.', 409);
  if (r === 'running') throw new ActionRefused('Research is already running for this client. It takes a few minutes; reload to see it.', 409);
  return r;
}));

/** EV1.1 (Ali, Q1 A): what this client signed up for. null clears the choice back to the form answer. */
const engagementSchema = z.object({ engagement: z.enum(ENGAGEMENTS).nullable() }).strict();
router.put(`${BASE}/:id/engagement`, requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
  if (!UUID.test(String(req.params.id))) return res.status(404).json({ error: 'No such client' });
  const parsed = engagementSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'engagement must be build, guide, train or null' });
  try {
    res.json({ ok: true, result: await setEngagement(String(req.params.id), parsed.data.engagement) });
  } catch (err) {
    if (err instanceof EngagementRefused) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

export default router;
