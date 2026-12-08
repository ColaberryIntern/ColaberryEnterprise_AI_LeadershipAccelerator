import { Router, type Response } from 'express';
import { z } from 'zod';
import { agentsFor, coryAllowed, liveMayaDesk, type AgentDeps } from '../../services/board/officeAgents';
import { CoryRefused, corySendState, runCoryCommand, sendToCory, sqlCorySendStore, type CoryDeps, type CoryOutcome } from '../../services/board/officeCory';
import { MessageRefused, myEnrollment } from '../../services/board/boardOnline';
import type { BoardIdentity } from '../../services/board/boardIdentity';
import { sendValidated } from '../campusRoutes';
import { failOffice, officeViewer } from './boardOfficeRoutes';

/**
 * The AI agents of the Work Connect office (WC1.3, CC-20261205-sch1). Behind requireBoard (401); a student-only sign-in 403.
 *
 *   GET  /api/board/office/agents                 the agents group for this person (Chat only where it would be answered)
 *   POST /api/board/office/agents/maya/open        open or find the portal DM with Maya's desk (409 off duty). Idempotent.
 *   POST /api/board/office/cory {command, clientId}  owner only (403 otherwise). 200 done | 202 working | 502 failed.
 *   GET  /api/board/office/cory/:clientId          what that send came to (404 when it is not yours or unknown)
 * Reading and sending in Maya's thread use the shared board DM routes (/api/board/messages/:roomId).
 */
export interface AgentRouteDeps { agents: AgentDeps; cory: CoryDeps; openMaya(viewer: BoardIdentity, mayaEnrollmentId: string): Promise<{ roomId: string }> }

const AgentOut = z.object({ key: z.string(), name: z.string(), title: z.string(), chat: z.boolean(), link: z.string().nullable(), note: z.string().nullable() }).strict();
const AgentsOut = z.object({ agents: z.array(AgentOut) }).strict();
const CoryIn = z.object({ command: z.string().trim().min(1).max(2000), clientId: z.string().uuid() }).strict();
const ClientId = z.string().uuid();
const logJson = (level: 'info' | 'warn' | 'error', event: string, errorClass?: string) => (level === 'error' ? console.error : console.log)(JSON.stringify({
  timestamp: new Date().toISOString(), level, service: 'backend', event, outcome: level === 'info' ? 'success' : 'failure', ...(errorClass ? { error_class: errorClass } : {}), context: {} }));

function sendOutcome(res: Response, out: CoryOutcome): void {
  if (out.state === 'done') { res.json({ state: 'done', reply: out.reply, duplicate: out.duplicate }); return; }
  if (out.state === 'working') { res.status(202).json({ state: 'working' }); return; }
  res.status(502).json({ state: 'failed', error: out.error, error_class: out.errorClass });
}

export function officeAgentRoutes(deps: AgentRouteDeps): Router {
  const router = Router();
  router.get('/api/board/office/agents', async (req, res) => {
    if (!officeViewer(req, res)) return;
    try { sendValidated(res, AgentsOut, { agents: await agentsFor(req.board!, deps.agents) }, 'board_office_agents'); } catch (err) { failOffice(res, err, 'board_office_agents_failed'); }
  });

  router.post('/api/board/office/agents/maya/open', async (req, res) => {
    if (!officeViewer(req, res)) return;
    try {
      const desk = await deps.agents.mayaDesk(req.board!);
      if (!desk.onDuty || !desk.enrollmentId) { res.status(409).json({ error: 'Maya is not taking chats right now. Try again soon.', error_class: 'MayaOffDuty' }); return; }
      res.json(await deps.openMaya(req.board!, desk.enrollmentId));
    } catch (err) {
      if (err instanceof MessageRefused) { res.status(err.status).json({ error: err.message, error_class: 'MessageRefused' }); return; }
      if ((err as Error)?.name === 'DmError') { res.status(400).json({ error: (err as Error).message, error_class: 'DmError' }); return; }
      failOffice(res, err, 'board_office_maya_open_failed');
    }
  });

  router.post('/api/board/office/cory', async (req, res) => {
    if (!officeViewer(req, res)) return;
    if (!coryAllowed(req.board!)) { res.status(403).json({ error: 'Chat with Cory is for Ali for now.', error_class: 'NotCoryAuthorized' }); return; }
    const b = CoryIn.safeParse(req.body);
    if (!b.success) { res.status(400).json({ error: 'Write a message (up to 2,000 characters).', error_class: 'ValidationError' }); return; }
    try { sendOutcome(res, await sendToCory(req.board!.email, b.data.clientId, b.data.command, deps.cory)); } catch (err) {
      if (err instanceof CoryRefused) { res.status(err.status).json({ error: err.message, error_class: 'CoryRefused' }); return; }
      failOffice(res, err, 'board_office_cory_failed');
    }
  });

  router.get('/api/board/office/cory/:clientId', async (req, res) => {
    if (!officeViewer(req, res)) return;
    if (!coryAllowed(req.board!)) { res.status(403).json({ error: 'Chat with Cory is for Ali for now.', error_class: 'NotCoryAuthorized' }); return; }
    const id = ClientId.safeParse(req.params.clientId);
    if (!id.success) { res.status(400).json({ error: 'Invalid message id.', error_class: 'ValidationError' }); return; }
    try {
      const out = await corySendState(req.board!.email, id.data, deps.cory.store);
      if (!out) { res.status(404).json({ error: 'No such message.', error_class: 'NotFound' }); return; }
      sendOutcome(res, out);
    } catch (err) { failOffice(res, err, 'board_office_cory_poll_failed'); }
  });
  return router;
}

async function openMayaDm(viewer: BoardIdentity, mayaEnrollmentId: string): Promise<{ roomId: string }> {
  const me = await myEnrollment(viewer);
  const { openDm } = await import('../../services/communityRooms/dmService');
  return openDm(me.id, mayaEnrollmentId, me.cohortId);
}

export default officeAgentRoutes({
  agents: { mayaDesk: liveMayaDesk, log: (ev, cls) => logJson('warn', ev, cls) },
  cory: { store: sqlCorySendStore, run: runCoryCommand, log: logJson },
  openMaya: openMayaDm,
});
