import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { checkIn, reposFor } from '../../services/board/boardPresence';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';

/**
 * SYNAPSE live status and linked repos (CC-20261201-hn2n). Both sit behind the board sign-in, and need an email that
 * Enterprise knows.
 *
 *   POST /api/board/presence  {active} -> checks this board in, then returns who is live: names and roles, never emails.
 *                                         Approvers also get people who are offline, and when each was last seen.
 *   GET  /api/board/repos     the GitHub repos linked to the caller's own account. No tokens.
 */
const router = Router();
const Beat = z.object({ active: z.boolean() }).strict();
const PresenceOut = z.object({ live: z.number().int(), people: z.array(z.object({ name: z.string(), role: z.string(),
  kind: z.enum(['employee', 'intern', 'other']), // SW5.3: the Work Connect page groups by this
  status: z.enum(['active', 'live', 'offline']), me: z.boolean(), lastSeenAt: z.string().nullable() }).strict()) }).strict();
const ReposOut = z.object({ repos: z.array(z.object({ name: z.string(), url: z.string() }).strict()) }).strict();

function requireKnown(req: Request, res: Response, next: NextFunction): void {
  if (!req.board!.known) { res.status(404).json({ error: 'Your email is not linked to a platform account yet. Ask Ali or Kes to add you.', error_class: 'NotLinked' }); return; }
  next();
}

router.post('/api/board/presence', requireKnown, async (req, res) => {
  const b = Beat.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Say whether you are active.' }); return; }
  try { sendValidated(res, PresenceOut, await checkIn(req.board!, b.data.active), 'board_presence'); } catch (err) { fail(res, err, 'board_presence_failed'); }
});

router.get('/api/board/repos', requireKnown, async (req, res) => {
  try { sendValidated(res, ReposOut, { repos: await reposFor(req.board!.email) }, 'board_repos'); } catch (err) { fail(res, err, 'board_repos_failed'); }
});

export default router;
