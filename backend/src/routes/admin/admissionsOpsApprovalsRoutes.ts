import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { listApprovals } from '../../services/admissionsOps/approvals/approvalQueue';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Approvals queue (AO5.3), under /api/admin/admissions-ops (mgmtSectionGate maps it; requireSection on the route).
 *   GET /approvals?status=open|approved|held   the queue with each item's kind, channel, what and why, the records
 *                                               behind it, who prepared it, and (approved only) the text to copy.
 * Deciding stays POST /approvals/:id/decide in admissionsOpsAgentRoutes.ts (the agent is refused there). Read only.
 */
const Query = z.object({ status: z.enum(['open', 'approved', 'held']).default('open') }).strict();
const Item = z.object({
  id: z.string(), created_at: z.string(), level: z.number().int().min(1).max(5), action: z.string(), kind: z.string(), screen: z.string(),
  channel: z.string().nullable(), what: z.string(), why: z.string().nullable(), draft: z.string().nullable(),
  records: z.array(z.object({ system: z.string(), ref: z.string(), href: z.string().nullable() })),
  prepared_by_kind: z.string(), prepared_by: z.string(), on_behalf_of: z.string(),
  status: z.enum(['open', 'approved', 'held']), decided_by: z.string().nullable(), decided_at: z.string().nullable(),
  copy_text: z.string().nullable(), deep_link: z.string().nullable(),
});
const ListOut = z.object({ status: z.enum(['open', 'approved', 'held']), items: z.array(Item) });

export async function getApprovals(req: Request, res: Response): Promise<void> {
  const q = Query.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: 'Status is open, approved or held.' }); return; }
  try { sendValidated(res, ListOut, { status: q.data.status, items: await listApprovals(q.data.status) }, 'admissions_ops_approvals'); }
  catch (err) { logFailure('admissions_ops_approvals_failed', err); res.status(500).json({ error: 'Approvals did not load.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/approvals', requireSection('admissions_ops'), getApprovals);

export default router;
