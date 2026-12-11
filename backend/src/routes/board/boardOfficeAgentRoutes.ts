import { Router, type Response } from 'express';
import { z } from 'zod';
import { agentsFor, coryAllowed, liveDeliveredAgents, liveMayaDesk, type AgentDeps } from '../../services/board/officeAgents';
import { CoryRefused, corySendState, runCoryCommand, sendToCory, sqlCorySendStore, type CoryDeps, type CoryOutcome } from '../../services/board/officeCory';
import { MessageRefused, myEnrollment } from '../../services/board/boardOnline';
import type { BoardIdentity } from '../../services/board/boardIdentity';
import { sendValidated } from '../campusRoutes';
import { failOffice, officeViewer } from './boardOfficeRoutes';
import { officeLog, type OfficeCtx } from './officeLog';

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
const AgentsOut = z.object({ agents: z.array(AgentOut), notice: z.string().nullable() }).strict();
const CoryIn = z.object({ command: z.string().trim().min(1).max(2000), clientId: z.string().uuid() }).strict();
const ClientId = z.string().uuid();
const CoryOut = z.discriminatedUnion('state', [
  z.object({ state: z.literal('done'), reply: z.object({ message: z.string() }).strict(), duplicate: z.boolean() }).strict(),
  z.object({ state: z.literal('working') }).strict(),
  z.object({ state: z.literal('failed'), error: z.string(), error_class: z.string() }).strict(),
]);
const MayaOpenOut = z.object({ roomId: z.string().min(1) }).strict();
type CoryBody = z.infer<typeof CoryOut>;

const ctxOf = (res: Response) => res.locals.officeCtx as OfficeCtx | undefined;
/** The Cory deps for this request: its log lines carry the request's correlation id and duration. */
const withLog = (cory: CoryDeps, res: Response): CoryDeps => ({ ...cory, log: (level, event, cls) => officeLog(ctxOf(res), level, event, cls) });

function sendOutcome(res: Response, out: CoryOutcome, event: string): void {
  let body: CoryBody;
  if (out.state === 'done') body = { state: 'done', reply: out.reply, duplicate: out.duplicate };
  else if (out.state === 'working') { res.status(202); body = { state: 'working' }; } else { res.status(502); body = { state: 'failed', error: out.error, error_class: out.errorClass }; }
  officeLog(ctxOf(res), out.state === 'failed' ? 'warn' : 'info', event, out.state === 'failed' ? out.errorClass : undefined, { state: out.state });
  sendValidated(res, CoryOut, body, event);
}

export function officeAgentRoutes(deps: AgentRouteDeps): Router {
  const router = Router();
  router.get('/api/board/office/agents', async (req, res) => {
    if (!officeViewer(req, res)) return;
    try { sendValidated(res, AgentsOut, { ...await agentsFor(req.board!, { ...deps.agents, log: (ev, cls) => officeLog(ctxOf(res), 'warn', ev, cls) }) }, 'board_office_agents'); } catch (err) { failOffice(res, err, 'board_office_agents_failed'); }
  });

  router.post('/api/board/office/agents/maya/open', async (req, res) => {
    if (!officeViewer(req, res)) return;
    try {
      const desk = await deps.agents.mayaDesk(req.board!);
      if (!desk.onDuty || !desk.enrollmentId) { res.status(409).json({ error: 'Maya is not taking chats right now. Try again soon.', error_class: 'MayaOffDuty' }); return; }
      const room = await deps.openMaya(req.board!, desk.enrollmentId);
      officeLog(ctxOf(res), 'info', 'board_office_maya_open');
      sendValidated(res, MayaOpenOut, { roomId: String(room.roomId) }, 'board_office_maya_open');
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
    try { sendOutcome(res, await sendToCory(req.board!.email, b.data.clientId, b.data.command, withLog(deps.cory, res)), 'board_office_cory'); } catch (err) {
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
      sendOutcome(res, out, 'board_office_cory_poll');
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
  agents: { mayaDesk: liveMayaDesk, delivered: liveDeliveredAgents, log: (ev, cls) => officeLog(undefined, 'warn', ev, cls) },
  cory: { store: sqlCorySendStore, run: runCoryCommand },
  openMaya: openMayaDm,
});
