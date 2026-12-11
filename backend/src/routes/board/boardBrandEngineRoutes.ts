import type { NextFunction, Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import { makeQueueRouter, type QueueAccess } from '../brandContentQueueRouter';
import type { ProgramView } from '../../services/brandContent/programStore';

/**
 * The approval queue for SYNAPSE (BE2.1): /api/board/brand-engine/queue, behind the board's own
 * requireBoard (boardRoutes.ts). Board sign-in carries an email, not an admin id, so:
 *
 *   WHO   the program's approver (matched by their admin email), or Ali when no approver is set.
 *         Everyone else signed in to the board gets 403.
 *   ACTOR the approver's admin id, looked up by email, so the approval event records them exactly as
 *         the web page would (actor_admin_id AND actor_email), not as an anonymous board user.
 *
 * Mounted only while BRAND_CONTENT_ENGINE_ENABLED is on (mountBrandContentBoard); off, the path falls
 * through to the board's own 404.
 */

export interface AdminLookup {
  emailOf(adminId: string): Promise<string | null>;
  idOf(email: string): Promise<string | null>;
}

export const sqlAdminLookup: AdminLookup = {
  async emailOf(adminId) {
    const rows = await sequelize.query<{ email: string }>('SELECT email FROM admin_users WHERE id = :id', { replacements: { id: adminId }, type: QueryTypes.SELECT });
    return rows[0]?.email ?? null;
  },
  async idOf(email) {
    const rows = await sequelize.query<{ id: string }>('SELECT id FROM admin_users WHERE LOWER(email) = LOWER(:email)', { replacements: { email }, type: QueryTypes.SELECT });
    return rows[0]?.id ?? null;
  },
};

export function boardQueueAccess(admins: AdminLookup = sqlAdminLookup): QueueAccess {
  return {
    async actorFor(req: Request, program: ProgramView) {
      const email = req.board?.email;
      if (!email) return null;
      const approverId = (program.fields.approver_admin_id as string | null) ?? null;
      const approverEmail = approverId ? await admins.emailOf(approverId) : null;
      const allowed = approverEmail ? approverEmail.toLowerCase() === email.toLowerCase() : isCoryAuthorizedIdentity({ email });
      if (!allowed) return null;
      return { adminId: (await admins.idOf(email)) ?? null, email };
    },
  };
}

/** Defensive: requireBoard runs before this on every /api/board path; a request without a board identity is never served. */
function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.board) { res.status(401).json({ error: 'Sign in to the board first.' }); return; }
  next();
}

export function boardBrandEngineRoutes(access: QueueAccess = boardQueueAccess()) {
  return makeQueueRouter('/api/board/brand-engine/queue', signedIn, access, 'board');
}
