import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { decideLink, resolveIdentity, reviewQueue } from '../../services/admissionsOps/identity/identityService';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Identity links (AO3.3), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on each route).
 *   POST /identity/resolve/:ref     match one student (platform enrollment id) across the live systems; idempotent
 *   GET  /identity/review           the possible-duplicates queue (needs_review)
 *   POST /identity/:id/decide       a person confirms or rejects a queued candidate
 * Writing links is a person's action in this release: a request marked X-Ops-Actor: agent is refused (403).
 */
const RefParams = z.object({ ref: z.string().uuid() });
const IdParams = z.object({ id: z.string().uuid() });
const DecideBody = z.object({ decision: z.enum(['confirm', 'reject']) }).strict();
const ResolveResult = z.object({ enterprise_ref: z.string(), found: z.boolean(), systems: z.array(z.object({ system: z.string(), outcome: z.string(), detail: z.string().nullable() })) });
const Queue = z.object({ items: z.array(z.object({ id: z.string(), enterprise_ref: z.string(), system: z.string(), system_id: z.string(), reason: z.string().nullable(), created_at: z.union([z.string(), z.date()]) })) });
const Decided = z.object({ status: z.literal('decided'), id: z.string(), result: z.enum(['linked', 'rejected']), already: z.boolean() });

function refuseAgent(req: Request, res: Response): boolean {
  if (callerOf(req).actor !== 'agent') return false;
  res.status(403).json({ error: 'Identity links are decided by a person.' });
  return true;
}

export async function postResolve(req: Request, res: Response): Promise<void> {
  if (refuseAgent(req, res)) return;
  const p = RefParams.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Malformed student id.' }); return; }
  try {
    const r = await resolveIdentity(p.data.ref);
    if (!r.found) { res.status(404).json({ error: 'No such student.' }); return; }
    sendValidated(res, ResolveResult, r, 'admissions_ops_identity_resolve');
  } catch (err) { logFailure('admissions_ops_identity_resolve_failed', err); res.status(500).json({ error: 'Matching did not finish. Nothing was linked.' }); }
}

export async function getReview(_req: Request, res: Response): Promise<void> {
  try { sendValidated(res, Queue, { items: await reviewQueue() }, 'admissions_ops_identity_review'); }
  catch (err) { logFailure('admissions_ops_identity_review_failed', err); res.status(500).json({ error: 'Could not load the queue.' }); }
}

export async function postDecideLink(req: Request, res: Response): Promise<void> {
  if (refuseAgent(req, res)) return;
  const p = IdParams.safeParse(req.params);
  const b = DecideBody.safeParse(req.body);
  if (!p.success || !b.success) { res.status(400).json({ error: 'Malformed decision.' }); return; }
  try {
    const r = await decideLink(p.data.id, b.data.decision, callerOf(req).onBehalfOf);
    if (r.status === 'not_found') { res.status(404).json({ error: 'No such link.' }); return; }
    sendValidated(res, Decided, r, 'admissions_ops_identity_decide');
  } catch (err) { logFailure('admissions_ops_identity_decide_failed', err); res.status(500).json({ error: 'The decision was not recorded.' }); }
}

const router = Router();
router.post('/api/admin/admissions-ops/identity/resolve/:ref', requireSection('admissions_ops'), postResolve);
router.get('/api/admin/admissions-ops/identity/review', requireSection('admissions_ops'), getReview);
router.post('/api/admin/admissions-ops/identity/:id/decide', requireSection('admissions_ops'), postDecideLink);

export default router;
