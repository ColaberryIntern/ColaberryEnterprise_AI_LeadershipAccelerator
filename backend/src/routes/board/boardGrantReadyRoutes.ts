import { Router, type Response } from 'express';
import { z } from 'zod';
import { logFailure, sendValidated } from '../campusRoutes';
import { fail, requireApprover } from './boardRouteKit';
import { GrantReadyRefused, completeGrantReady, listGrantReady, type GrantReadyDeps } from '../../services/board/grantReady';
import { CapabilityConfirmationRefusedError } from '../../services/agentDomain/capabilityConfirmationService';
// The error class via assignExistingToolService's re-export: only grant CALLERS import the grant service itself (AF3.5 guard).
import { ToolGrantRefusedError } from '../../services/agentDomain/assignExistingToolService';

/**
 * Grant-ready tool requests on the approver's board (CC-20261222-tmag). See services/board/grantReady.ts for the why.
 *
 *   GET  /api/board/queue/grant-ready              approvers: tool requests approved to build whose tool is now in the
 *                                                  running build and not yet confirmed + granted + switched on
 *   POST /api/board/queue/grant-ready/:id/complete Super Admin only (checked against admin_users for the verified board
 *                                                  email): {evidence} -> confirm, grant, enable, each only when not done
 *
 *   200 { id, confirmed, granted, enabled } each 'recorded' | 'already'   (a replay answers all 'already')
 *   400 bad id or body   403 not a Super Admin (named)   404 unknown request   409 not ready, or a refusal with every issue
 *   500 logged
 * The actor is req.board.email, from the verified board session, and nowhere else.
 */
const Evidence = z.object({
  kind: z.string().trim().min(3).max(200), source: z.string().trim().min(3).max(500), observed_at: z.string().trim().min(8).max(40),
  evaluated_by: z.string().trim().min(3).max(320), summary: z.string().trim().max(4000).default(''),
}).strict();
const CompleteIn = z.object({ evidence: Evidence }).strict();
const Steps = z.object({ confirmed: z.boolean(), granted: z.boolean(), enabled: z.boolean() }).strict();
const ItemOut = z.object({ id: z.string(), title: z.string(), from: z.string(), agentName: z.string(), toolName: z.string(),
  capabilityId: z.string(), ticketUrl: z.string().nullable(), steps: Steps,
  evidenceDraft: z.object({ kind: z.string(), source: z.string(), observed_at: z.string(), evaluated_by: z.string(), summary: z.string() }).strict() }).strict();
const ListOut = z.object({ items: z.array(ItemOut) }).strict();
const Outcome = z.enum(['recorded', 'already']);
const CompleteOut = z.object({ id: z.string(), confirmed: Outcome, granted: Outcome, enabled: Outcome }).strict();

function refused(res: Response, err: unknown): boolean {
  if (err instanceof GrantReadyRefused) { res.status(err.status).json({ error: err.message, error_class: err.errorClass, issues: err.issues }); return true; }
  if (err instanceof CapabilityConfirmationRefusedError || err instanceof ToolGrantRefusedError) {
    const step = err instanceof CapabilityConfirmationRefusedError ? 'The capability confirmation' : 'The tool grant';
    logFailure('board_grant_ready_refused', err, 'warn');
    res.status(409).json({ error: `${step} was refused. Nothing after it was done.`, error_class: err.name, issues: err.issues });
    return true;
  }
  return false;
}

export function grantReadyRoutes(depsOf: () => Promise<GrantReadyDeps> = async () => (await import('../../services/board/grantReadyStore')).sqlGrantReadyDeps): Router {
  const router = Router();

  router.get('/api/board/queue/grant-ready', requireApprover, async (req, res) => {
    try { sendValidated(res, ListOut, { items: await listGrantReady(req.board!.email, await depsOf()) }, 'board_grant_ready'); }
    catch (err) { fail(res, err, 'board_grant_ready_failed'); }
  });

  router.post('/api/board/queue/grant-ready/:id/complete', requireApprover, async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id), b = CompleteIn.safeParse(req.body);
    if (!id.success || !b.success) { res.status(400).json({ error: 'Name the evidence you reviewed: kind, source, when, and who evaluated it.', error_class: 'ValidationError' }); return; }
    try {
      const out = await completeGrantReady(id.data, req.board!.email, b.data.evidence, await depsOf());
      console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'info', service: 'backend', event: 'board_grant_ready_completed',
        outcome: 'success', context: { change_request_id: id.data, by: req.board!.email, ...out } }));
      sendValidated(res, CompleteOut, out, 'board_grant_ready_complete');
    } catch (err) { if (!refused(res, err)) fail(res, err, 'board_grant_ready_complete_failed'); }
  });

  return router;
}

export default grantReadyRoutes();
