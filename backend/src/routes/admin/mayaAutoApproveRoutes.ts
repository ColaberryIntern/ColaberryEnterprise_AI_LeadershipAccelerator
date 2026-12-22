import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAdmin, isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import { classifyError } from '../../utils/errorClassifier';
import { AutoApproveUpdateSchema } from '../../services/maya/autoApprove/autoApproveSettings';
import { flagAutoSend, readAutoApproveStatus, updateAutoApprove } from '../../services/maya/autoApprove/autoApproveAdmin';

/**
 * Explorer Growth auto-approval: read the dials, change them, flag an auto-sent message.
 *
 * Paths are `auto-approve...`, not children of `/outbound/`, so `/outbound/:id` cannot capture
 * them. Every route is behind `requireAdmin`; making sending MORE permissive is additionally
 * checked against `isCoryAuthorizedIdentity` inside the service (Ali or a super_admin), because the
 * authority depends on the body, not the path. The decider is always the verified session; no body
 * field can name one.
 */

const router = Router();

const IdParam = z.object({ id: z.string().uuid() });

function fail(res: Response, event: string, err: unknown): void {
  const error_class = classifyError(err);
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'maya', event, outcome: 'failure', error_class }));
  res.status(500).json({ error: 'Auto-approval could not be read or changed. Nothing was changed.', error_class });
}

const STATUS_FOR: Record<string, number> = {
  needs_ali: 403, floor_not_met: 409, kill_switch_on: 409, explorer_send_off: 409, not_an_auto_send: 404,
};

router.get('/api/admin/maya/auto-approve', requireAdmin, async (_req: Request, res: Response) => {
  try {
    res.json(await readAutoApproveStatus());
  } catch (err) {
    fail(res, 'maya_auto_approve_read_failed', err);
  }
});

router.put('/api/admin/maya/auto-approve', requireAdmin, async (req: Request, res: Response) => {
  const parsed = AutoApproveUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid auto-approve settings', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    return;
  }
  const by = String(req.admin?.email ?? '').trim();
  if (!by) { res.status(401).json({ error: 'Authentication required' }); return; }
  try {
    const r = await updateAutoApprove(parsed.data, by, isCoryAuthorizedIdentity(req.admin));
    if (!r.ok) { res.status(STATUS_FOR[r.refusal] ?? 409).json(r); return; }
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'maya', event: 'maya_auto_approve_updated', outcome: 'success', context: { by, update: parsed.data } }));
    res.json(r);
  } catch (err) {
    fail(res, 'maya_auto_approve_update_failed', err);
  }
});

router.post('/api/admin/maya/auto-approve/flag/:id', requireAdmin, async (req: Request, res: Response) => {
  const params = IdParam.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: 'id must be a uuid' }); return; }
  const by = String(req.admin?.email ?? '').trim();
  if (!by) { res.status(401).json({ error: 'Authentication required' }); return; }
  try {
    const r = await flagAutoSend(params.data.id, by);
    if (!r.ok) { res.status(STATUS_FOR[r.refusal] ?? 409).json(r); return; }
    res.json(r);
  } catch (err) {
    fail(res, 'maya_auto_approve_flag_failed', err);
  }
});

export default router;
