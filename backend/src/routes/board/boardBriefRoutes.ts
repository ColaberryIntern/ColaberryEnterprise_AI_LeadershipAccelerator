import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { fail, requireApprover, requireGovTeam } from './boardRouteKit';
import type { SubjectType } from '../../services/board/ticketStore';

/**
 * "Post Brief" (2026-12-02, Ali: a button "that will allow it to post an updated copy of the brief to bc that way they
 * can decide when the updates are posted"). Posts the item's Brief (PDF + HTML) as a comment on its Basecamp ticket.
 * Same gate as opening that ticket: intern requests the approvers, gov contracts the gov team. Nothing is posted
 * unless someone presses it; the first Brief goes on its own when the ticket opens (services/board/boardBriefTicket).
 *
 *   POST /api/board/queue/tool/:id/brief-post     POST /api/board/queue/change/:id/brief-post     POST /api/board/gov/:projectId/brief-post
 *   201 { posted: true }   200 { posted: false, reason: 'just_posted' } (pressed twice in a minute)
 *   409 no ticket yet (open it first)   404 unknown item / bad id   500 logged (Basecamp or render failed; press again)
 */
const router = Router();

const handler = (type: SubjectType, param: string) => async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params[param]);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const { postBrief } = await import('../../services/board/boardBriefTicket');
    const out = await postBrief(type, id.data, 'manual', req.board!.email);
    if (out === 'posted') { res.status(201).json({ posted: true }); return; }
    if (out === 'already') { res.json({ posted: false, reason: 'just_posted' }); return; }
    if (out === 'no_ticket') { res.status(409).json({ error: 'It has no Basecamp ticket yet. Open its ticket first.', error_class: 'NoTicket' }); return; }
    res.status(404).json({ error: 'Not found' });
  } catch (err) { fail(res, err, 'board_brief_post_failed'); }
};

router.post('/api/board/queue/tool/:id/brief-post', requireApprover, handler('request', 'id'));
router.post('/api/board/queue/change/:id/brief-post', requireApprover, handler('request', 'id'));
router.post('/api/board/gov/:projectId/brief-post', requireGovTeam, handler('gov', 'projectId'));

export default router;
