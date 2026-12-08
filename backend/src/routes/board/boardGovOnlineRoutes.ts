import { Router, type Response } from 'express';
import { z } from 'zod';
import { govCard, GovMessageRefused, govOnlineFor, openGovConversation } from '../../services/board/govOnline';
import { sendValidated } from '../campusRoutes';
import { fail } from './boardRouteKit';

/**
 * GV3.2: Online now + messages for the gov team (services/board/govOnline.ts, rule in govOnlineAudience.ts). Behind requireBoard.
 *
 *   GET  /api/board/gov/online                 the gov people this person may see, online first. Names, never emails.
 *                                              Not on the gov team (Kes included, M0 decision 6): an empty list.
 *   POST /api/board/gov/messages/open {peerKey}  open or find the DM with someone in my gov list; 403 for anyone else
 *                                              (an intern cannot open a thread with another intern). Idempotent.
 *   GET  /api/board/gov/card/:projectId        a [govc:<id>] card: the contract's LIVE stage, only if my board shows it (404)
 * Sending and reading a thread use the shared board DM routes (/api/board/messages/:roomId, agent-builder-r1).
 * A message never approves anything: there is no decision route here.
 * Mounted before boardGovRoutes so these paths are never read as /api/board/gov/:projectId.
 */
const router = Router();
const OnlineOut = z.object({ people: z.array(z.object({ peerKey: z.string().nullable(), name: z.string(), relation: z.string(),
  status: z.enum(['active', 'live', 'offline']), lastSeen: z.string().nullable() }).strict()) }).strict();
const OpenIn = z.object({ peerKey: z.string().uuid() }).strict();
const OpenOut = z.object({ roomId: z.string() }).strict();
const CardOut = z.object({ projectId: z.string(), title: z.string(), stage: z.string(), stageLabel: z.string(), daysLeft: z.number().nullable() }).strict();
const ProjectId = z.string().uuid();

function refused(res: Response, err: unknown, event: string): void {
  if (err instanceof GovMessageRefused) { res.status(err.status).json({ error: err.message, error_class: err.errorClass }); return; }
  if ((err as Error)?.name === 'DmError') { res.status(400).json({ error: (err as Error).message, error_class: 'DmError' }); return; }
  fail(res, err, event);
}

router.get('/api/board/gov/online', async (req, res) => {
  try { const { people } = await govOnlineFor(req.board!); sendValidated(res, OnlineOut, { people }, 'board_gov_online'); } catch (err) { refused(res, err, 'board_gov_online_failed'); }
});

router.post('/api/board/gov/messages/open', async (req, res) => {
  const b = OpenIn.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Pick someone from Online now.', error_class: 'ValidationError' }); return; }
  try { sendValidated(res, OpenOut, await openGovConversation(req.board!, b.data.peerKey), 'board_gov_messages_open'); } catch (err) { refused(res, err, 'board_gov_messages_open_failed'); }
});

router.get('/api/board/gov/card/:projectId', async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const card = await govCard(req.board!, id.data);
    if (!card) { res.status(404).json({ error: 'That contract is not on your board.', error_class: 'NotOnYourBoard' }); return; }
    sendValidated(res, CardOut, card, 'board_gov_card');
  } catch (err) { fail(res, err, 'board_gov_card_failed'); }
});

export default router;
