import type { NextFunction, Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { sequelize } from '../../config/database';
import { isCoryAuthorizedIdentity } from '../../middlewares/authMiddleware';
import { makeQueueRouter, type QueueAccess } from '../brandContentQueueRouter';
import { makeIdeasRouter } from '../brandContentIdeasRouter';
import { makeVideosRouter } from '../brandContentVideosRouter';
import { makeTranscriptsRouter } from '../brandContentTranscriptsRouter';
import { makeClipsRouter } from '../brandContentClipsRouter';
import { makeBriefsRouter } from '../brandContentBriefsRouter';
import { makeResultsRouter } from '../brandContentResultsRouter';
import { logFailure, sendValidated } from '../campusRoutes';
import { listPrograms, type ProgramView } from '../../services/brandContent/programStore';
import { isProgramProducer } from '../../services/brandContent/producerRule';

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
      const allowed = approverEmail ? approverEmail.toLowerCase() === email.toLowerCase() : isCoryAuthorizedIdentity({ email: email.toLowerCase() }); // email case never decides access (the helper compares exactly)
      if (!allowed) return null;
      const adminId = (await admins.idOf(email)) ?? null;
      if (isProgramProducer(adminId, program)) return null; // BE6.2: producers never approve or publish
      return { adminId, email };
    },
  };
}

/** Defensive: requireBoard runs before this on every /api/board path; a request without a board identity is never served. */
function signedIn(req: Request, res: Response, next: NextFunction): void {
  if (!req.board) { res.status(401).json({ error: 'Sign in to the board first.' }); return; }
  next();
}

/** The brands with a content program, and their names (BE2.3). */
export type BrandProgramLister = () => Promise<Array<{ program: ProgramView; name: string }>>;

export const sqlBrandProgramLister: BrandProgramLister = async () => {
  const programs = await listPrograms();
  if (programs.length === 0) return [];
  const rows = await sequelize.query<{ id: string; name: string }>('SELECT id, name FROM brands WHERE id IN (:ids)', { replacements: { ids: programs.map((p) => p.brand_id) }, type: QueryTypes.SELECT });
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return programs.map((program) => ({ program, name: names.get(program.brand_id) ?? 'Unnamed brand' }));
};

const BrandsOut = z.object({ brands: z.array(z.object({ brand_id: z.string(), name: z.string() }).strict()) }).strict();

export function boardBrandEngineRoutes(access: QueueAccess = boardQueueAccess(), list: BrandProgramLister = sqlBrandProgramLister) {
  const router = makeQueueRouter('/api/board/brand-engine/queue', signedIn, access, 'board');
  router.use(makeIdeasRouter('/api/board/brand-engine/ideas', signedIn, access, 'board')); // BE3.1, same approver rule
  router.use(makeVideosRouter('/api/board/brand-engine/videos', signedIn, access, 'board')); // BE5.1, same approver rule
  router.use(makeTranscriptsRouter('/api/board/brand-engine/videos', signedIn, access, 'board')); // BE5.2
  router.use(makeClipsRouter('/api/board/brand-engine/videos', signedIn, access, 'board')); // BE5.3
  router.use(makeBriefsRouter('/api/board/brand-engine/briefs', signedIn, access, 'board')); // BE6.1
  router.use(makeResultsRouter('/api/board/brand-engine/results', signedIn, access, 'board')); // BE7.3 reads; BE8.1 (Release 5) adds what's working and grid-change decisions
  /**
   * GET /api/board/brand-engine/brands -> { brands: [{ brand_id, name }] }: only the brands whose queue
   * this person may act on (the same rule as the queue itself). SYNAPSE shows its Brand engine tab only
   * when the list is not empty, so nobody else ever sees it. Off (flag), the path is the board's 404.
   */
  router.get('/api/board/brand-engine/brands', signedIn, async (req, res) => {
    try {
      const mine: Array<{ brand_id: string; name: string }> = [];
      for (const { program, name } of await list()) {
        if (await access.actorFor(req, program)) mine.push({ brand_id: program.brand_id, name });
      }
      sendValidated(res, BrandsOut, { brands: mine }, 'brand_queue_board_brands');
    } catch (err) {
      logFailure('brand_queue_board_brands_failed', err);
      if (!res.headersSent) res.status(500).json({ error: 'Could not list your brands. Try again.' });
    }
  });
  return router;
}
