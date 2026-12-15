/**
 * Kill-switch restore routes (stop-guard R2, plan X5 / trace 2.10): the person-driven way out
 * for campaign messages the switch held. Nothing held is released by turning the flag off.
 *
 *   GET  /api/admin/system/kill-switch/restore-preview?activation_id=<uuid>[&per_hour=1..120]
 *   POST /api/admin/system/kill-switch/restore
 *        { activation_id, campaign_ids: uuid[], include_no_campaign?, per_hour? (1..120, default 30),
 *          cancel_held_for_changed? }
 *
 * BOTH routes require `requireAdmin` + `requireFullAdmin` (the preview lists campaigns and is
 * the input to a restore decision; a scoped management role reaches neither). Input is Zod-
 * validated: a malformed request is a 400 before any read. The restore is refused with 400
 * while the switch is on or unreadable.
 *
 * Mounted beside aiOpsRoutes (adminIntelligenceMounts.ts) rather than inside it, so this file
 * and the kill-switch POST parser change (R0) do not edit the same file. `/api/admin/system`
 * stays unmapped in mgmtSectionGate, so it is deny-by-default for scoped roles either way.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAdmin, requireFullAdmin } from '../../middlewares/authMiddleware';
import { previewRestore, restoreCampaigns, RestoreBody, RestorePreviewQuery, RestoreRefusedError } from '../../services/killSwitchRestore';
import { classifyError } from '../../utils/errorClassifier';

const router = Router();

const badRequest = (res: Response, error: z.ZodError): void => {
  res.status(400).json({ error: 'Invalid request', issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
};

function fail(res: Response, event: string, err: unknown): void {
  if (err instanceof RestoreRefusedError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const error_class = classifyError(err);
  console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event, outcome: 'failure', error_class }));
  res.status(500).json({ error: 'Restore request failed', error_class });
}

router.get('/api/admin/system/kill-switch/restore-preview', requireAdmin, requireFullAdmin, async (req: Request, res: Response) => {
  const parsed = RestorePreviewQuery.safeParse(req.query);
  if (!parsed.success) { badRequest(res, parsed.error); return; }
  try {
    res.json(await previewRestore(parsed.data.activation_id, parsed.data.per_hour));
  } catch (err) {
    fail(res, 'kill_switch.restore_preview_failed', err);
  }
});

router.post('/api/admin/system/kill-switch/restore', requireAdmin, requireFullAdmin, async (req: Request, res: Response) => {
  const parsed = RestoreBody.safeParse(req.body);
  if (!parsed.success) { badRequest(res, parsed.error); return; }
  try {
    const by = String((req as Request & { admin?: { email?: string } }).admin?.email || 'unknown_admin');
    res.json(await restoreCampaigns(parsed.data, by));
  } catch (err) {
    fail(res, 'kill_switch.restore_failed', err);
  }
});

export default router;
