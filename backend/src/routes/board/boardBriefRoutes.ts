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
 * Body (optional): { html: the page the board's 📋 Brief shows, reason: 'initial' | 'manual' }. 'initial' posts once per ticket.
 *   201 { posted: true }   200 { posted: false, reason: 'just_posted' } (pressed twice in a minute)
 *   409 no ticket yet (open it first)   404 unknown item / bad id   500 logged (Basecamp or render failed; press again)
 */
const router = Router();

/** The board's own Brief page (what 📋 Brief shows; capped well under the 5 MB body limit) and why it is being posted. */
const Body = z.object({ html: z.string().max(3_000_000).optional(), reason: z.enum(['initial', 'manual']).optional() }).strict();

const handler = (type: SubjectType, param: string) => async (req: Request, res: Response) => {
  const id = z.string().uuid().safeParse(req.params[param]);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  const body = Body.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Send the Brief page (at most 3 MB) and, optionally, why.', error_class: 'ValidationError' }); return; }
  // GP5: a gov contract posts its server-built Package Brief (one design); a page a client sends is ignored for gov.
  const html = type === 'gov' ? undefined : body.data.html;
  if (body.data.html !== undefined && !/^\s*<!doctype html>/i.test(body.data.html)) { res.status(400).json({ error: 'That is not a Brief page.', error_class: 'ValidationError' }); return; }
  try {
    const { postBrief } = await import('../../services/board/boardBriefTicket');
    const out = await postBrief(type, id.data, body.data.reason ?? 'manual', req.board!.email, html);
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
