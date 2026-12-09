import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { SkoolResponse } from '../../models';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { requireSocialPostingAllowed } from '../../middlewares/requireSocialPostingAllowed';
import { clearedSkoolHoldMetadata, isSkoolHeld } from '../../services/agents/skool/skoolPostingHold';

/**
 * The person's release for a Skool post held by the kill switch (stop-guard plan X5 R3 row, D7).
 *
 * A held Skool post keeps `approved` and carries `metadata.kill_switch_hold` (no existing status
 * can hold it; see skoolPostingHold.ts). The browser worker skips marked rows, so nothing posts
 * until a person calls this route. It clears ONLY the three hold keys, and only on an `approved`
 * row that carries the marker; everything else in metadata is kept.
 *
 * Auth: `requireAdmin`, the same guard as the other posting-approval routes (OpenClaw approve,
 * content approval). Releasing during a stop is itself approving an automatic send (rule 5), so
 * `requireSocialPostingAllowed` answers 409 while the switch is on or unreadable, before any read.
 */
const router = Router();
const UUID = z.string().uuid();

router.post('/api/admin/skool/responses/:id/release-hold', requireAdmin, requireSocialPostingAllowed, async (req: Request, res: Response) => {
  const id = UUID.safeParse(req.params.id);
  if (!id.success) return void res.status(400).json({ error: 'id must be a UUID' });
  try {
    const row = await SkoolResponse.findByPk(id.data);
    if (!row) return void res.status(404).json({ error: 'Skool response not found' });
    if (row.post_status !== 'approved' || !isSkoolHeld(row)) {
      return void res.status(409).json({ error: `Not held by the kill switch (status ${row.post_status}).`, held: false });
    }
    await row.update({ metadata: clearedSkoolHoldMetadata(row.metadata) });
    res.json({ success: true, id: row.id, post_status: row.post_status });
  } catch (err) {
    console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'skool_release_hold_failed', error_class: (err as Error)?.name ?? 'Error' }));
    res.status(500).json({ error: 'Could not release the hold.' });
  }
});

export default router;
