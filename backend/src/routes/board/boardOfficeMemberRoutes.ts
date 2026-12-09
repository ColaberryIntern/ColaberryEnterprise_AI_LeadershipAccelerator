import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import { sqlMemberMapStore, type MemberMapStore } from '../../services/discord/memberMap';
import { failOffice } from './boardOfficeRoutes';
import { officeCtx } from './officeLog';

/**
 * Work Connect office (WC3.2, CC-20261205-sch1): the owner's override of which staff member a Discord account is.
 * Behind requireBoard (401 without a board sign-in). Owner only (Ali / super_admin, the same check as the room channel PUT).
 *
 *   PUT    /api/board/office/members/:discordUserId {email}   upsert: the same mapping twice is one row, same answer.
 *   DELETE /api/board/office/members/:discordUserId           remove the override (name matching applies again).
 *                                                             Removing one that is not there is still 200 (idempotent).
 * The resolver that uses these rows is services/discord/memberMap.ts.
 */
export interface OfficeMemberRouteDeps { store: MemberMapStore; now?(): Date }

const DiscordUserId = z.string().regex(/^\d{17,20}$/);
const MemberIn = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();

function ownerOnly(req: Request, res: Response): boolean {
  officeCtx(req, res);
  if (isCoryAuthorizedIdentity({ email: req.board!.email })) return true;
  res.status(403).json({ error: 'Only the owner can map a Discord member to a staff member.', error_class: 'NotOwner' });
  return false;
}

export function officeMemberRoutes(deps: OfficeMemberRouteDeps): Router {
  const router = Router();
  const now = deps.now ?? (() => new Date());

  router.put('/api/board/office/members/:discordUserId', async (req, res) => {
    if (!ownerOnly(req, res)) return;
    const id = DiscordUserId.safeParse(req.params.discordUserId), body = MemberIn.safeParse(req.body);
    if (!id.success || !body.success) { res.status(400).json({ error: 'A Discord user id (17 to 20 digits) and an email are needed.', error_class: 'ValidationError' }); return; }
    try {
      await deps.store.set(id.data, body.data.email, req.board!.email, now());
      res.json({ ok: true, discordUserId: id.data, email: body.data.email });
    } catch (err) { failOffice(res, err, 'board_office_member_failed'); }
  });

  router.delete('/api/board/office/members/:discordUserId', async (req, res) => {
    if (!ownerOnly(req, res)) return;
    const id = DiscordUserId.safeParse(req.params.discordUserId);
    if (!id.success) { res.status(400).json({ error: 'A Discord user id (17 to 20 digits) is needed.', error_class: 'ValidationError' }); return; }
    try {
      res.json({ ok: true, removed: await deps.store.clear(id.data) });
    } catch (err) { failOffice(res, err, 'board_office_member_failed'); }
  });
  return router;
}

export default officeMemberRoutes({ store: sqlMemberMapStore });
