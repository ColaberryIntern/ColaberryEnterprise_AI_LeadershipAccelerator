import { Router } from 'express';
import { z } from 'zod';
import { sendValidated } from '../campusRoutes';
import { fail, requireGovTeam } from './boardRouteKit';

/**
 * GP3 (CC-20261205-sch1): Ask, a question from the board to the interns on a gov contract's Basecamp to-do.
 *
 *   POST /api/board/gov/:projectId/ask   body { question: 1..2000 chars, clientId: uuid } (strict)
 *     401 no board sign-in (requireBoard on /api/board)   403 not the gov team (requireGovTeam) or not this contract's owner,
 *     the gov lead or an approver (NotContractOwner)   400 bad id / body   409 viewing as someone else (ViewingAs, nothing
 *     read or posted) or the contract has no gov ticket yet (NoTicket)   502 Basecamp failed or the token is not Ali's
 *     (its error_class; nothing posted, the claim released)   500 logged
 *     200 { posted: true } | { posted: false, reason: 'already_asked' } (same clientId again: posted once)
 * View as: the board sends ?as= only while viewing as; any ?as= (or an identity named in the body) is refused, because a
 * question must be posted by the person who actually typed it. The service is services/board/govAsk.ts.
 */
const router = Router();
const ProjectId = z.string().uuid();
const AskIn = z.object({ question: z.string().trim().min(1).max(2000), clientId: z.string().uuid() }).strict();
const AskOut = z.union([z.object({ posted: z.literal(true) }).strict(), z.object({ posted: z.literal(false), reason: z.literal('already_asked') }).strict()]);
const IDENTITY_FIELDS = ['as', 'email', 'asEmail', 'viewAs', 'onBehalfOf'];

router.post('/api/board/gov/:projectId/ask', requireGovTeam, async (req, res) => {
  const id = ProjectId.safeParse(req.params.projectId);
  if (!id.success) { res.status(400).json({ error: 'That is not a contract id.', error_class: 'ValidationError' }); return; }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (req.query.as !== undefined || IDENTITY_FIELDS.some((f) => f in body)) {
    res.status(409).json({ error: 'You are viewing as someone else. Switch back to yourself to ask.', error_class: 'ViewingAs' }); return;
  }
  const input = AskIn.safeParse(body);
  if (!input.success) { res.status(400).json({ error: 'Type a question (up to 2,000 characters).', error_class: 'ValidationError' }); return; }
  try {
    const { postAsk, defaultAskDeps } = await import('../../services/board/govAsk');
    const who = req.board!;
    const out = await postAsk(id.data, { email: who.email, name: who.name, isApprover: !!who.isApprover, isGovLead: !!who.isGovLead }, input.data, defaultAskDeps());
    if (!out.posted && out.reason === 'not_owner') {
      res.status(403).json({ error: 'Only this contract\'s owner, the gov lead or an approver can ask.', error_class: 'NotContractOwner' }); return;
    }
    if (!out.posted && out.reason === 'no_ticket') {
      res.status(409).json({ error: 'This contract has no Basecamp to-do yet. Open its ticket first.', error_class: 'NoTicket' }); return;
    }
    sendValidated(res, AskOut, out.posted ? { posted: true } : { posted: false, reason: 'already_asked' }, 'board_gov_ask');
  } catch (err) {
    const { GovBcError } = await import('../../services/factory/govBasecampClient');
    if (err instanceof GovBcError) {
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'board_gov_ask_bc_failed',
        outcome: 'failure', error_class: err.errorClass, context: { status: err.status } }));
      // GP3a: a timeout may have landed: say so (pressing again is safe: the marker check never posts twice).
      const error = err.errorClass === 'TimeoutError' ? 'Basecamp did not answer in time. It may have posted; pressing Ask again is safe.'
        : 'Basecamp did not take the question. Nothing was posted; try again.';
      res.status(502).json({ error, error_class: err.errorClass }); return;
    }
    fail(res, err, 'board_gov_ask_failed');
  }
});

export default router;
