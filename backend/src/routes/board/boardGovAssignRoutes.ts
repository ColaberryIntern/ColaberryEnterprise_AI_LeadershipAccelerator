import { Router } from 'express';
import { z } from 'zod';
import { fail, requireGovDecider } from './boardRouteKit';
import { sendValidated } from '../campusRoutes';

/**
 * Gov-bid assignment on the server (GV1.4, Gov Contracts process Release 1). Behind the board sign-in (boardRoutes mounts
 * requireBoard on /api/board) AND the gov-decider guard (GOV_DECIDERS, default Ali only; Kes is left out for now).
 * Replaces SYNAPSE's ssh pipe into the container, so assigning no longer needs the production key on the caller's machine.
 *
 *   GET  /api/board/gov/interns          the intern picker (gov team first)                  200 { interns }
 *   GET  /api/board/gov/assignable       bids ready to assign (attested, extracted, unassigned) 200 { bids }
 *   POST /api/board/gov/assign           { key: gws:<uuid>, assignee: <identity uuid> }
 *        202 { runId, status, started }  (a running run for the same bid is joined, never doubled)   400 bad body
 *   GET  /api/board/gov/assign/:runId    200 { runId, key, status: running|done|failed, result?, error?, errorClass? }  404
 */
const router = Router();
const Key = z.string().regex(/^gws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const AssignBody = z.object({ key: Key, assignee: Uuid }).strict();

const InternsOut = z.object({ interns: z.array(z.object({ identityId: z.string(), email: z.string(), name: z.string(),
  hasProject: z.boolean(), onGov: z.boolean() }).strict()) }).strict();
const BidsOut = z.object({ bids: z.array(z.object({ key: z.string(), title: z.string(), agency: z.string(), deadline: z.string().nullable() }).strict()) }).strict();
const RunOut = z.object({ runId: z.string(), key: z.string(), status: z.enum(['running', 'done', 'failed']), started: z.boolean().optional(),
  result: z.record(z.string(), z.unknown()).nullable().optional(), error: z.string().nullable().optional(), errorClass: z.string().nullable().optional() }).strict();

router.get('/api/board/gov/interns', requireGovDecider, async (_req, res) => {
  try {
    const { listInterns } = await import('../../services/board/govAssignServer');
    sendValidated(res, InternsOut, { interns: await listInterns() }, 'board_gov_interns');
  } catch (err) { fail(res, err, 'board_gov_interns_failed'); }
});

router.get('/api/board/gov/assignable', requireGovDecider, async (_req, res) => {
  try {
    const { listAssignableBids } = await import('../../services/board/govAssignServer');
    sendValidated(res, BidsOut, { bids: await listAssignableBids(new Date().toISOString()) }, 'board_gov_assignable');
  } catch (err) { fail(res, err, 'board_gov_assignable_failed'); }
});

router.post('/api/board/gov/assign', requireGovDecider, async (req, res) => {
  const body = AssignBody.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ error: 'Send { key: "gws:<uuid>", assignee: "<identity uuid>" }.', error_class: 'ValidationError' }); return; }
  try {
    const { startAssignRun } = await import('../../services/board/govAssignRuns');
    const { run, started } = await startAssignRun({ key: body.data.key, assignee: body.data.assignee, actor: req.board!.email });
    res.status(202);
    sendValidated(res, RunOut, { runId: run.id, key: run.key, status: run.status, started }, 'board_gov_assign');
  } catch (err) { fail(res, err, 'board_gov_assign_failed'); }
});

router.get('/api/board/gov/assign/:runId', requireGovDecider, async (req, res) => {
  const id = Uuid.safeParse(req.params.runId);
  if (!id.success) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const { getAssignRun } = await import('../../services/board/govAssignRuns');
    const run = await getAssignRun(id.data);
    if (!run) { res.status(404).json({ error: 'Not found' }); return; }
    sendValidated(res, RunOut, { runId: run.id, key: run.key, status: run.status,
      result: run.result as unknown as Record<string, unknown> | null, error: run.error, errorClass: run.errorClass }, 'board_gov_assign_run');
  } catch (err) { fail(res, err, 'board_gov_assign_run_failed'); }
});

export default router;
