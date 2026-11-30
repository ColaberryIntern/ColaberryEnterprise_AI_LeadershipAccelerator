import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { subscribe } from '../../services/admissionsOps/guide/guideChannel';
import { agentEnabled, modeRow, setAgentEnabled, setMode, stop } from '../../services/admissionsOps/guide/guideState';
import { mayEditTargets } from '../../services/admissionsOps/today/targets';
import { logFailure, sendValidated } from '../campusRoutes';
import { callerOf } from './admissionsOpsAgentRoutes';

/**
 * Guide mode (AO9.1), under /api/admin/admissions-ops/agent (requireSection on each route).
 *   GET  /agent/stream    Server-Sent Events to the signed-in person's open workspace: navigate, annotate, mode and agent
 *                         events; Last-Event-ID replays what was missed. Opened with fetch (the Bearer header), not
 *                         EventSource, so the token never goes in a URL.
 *   GET  /agent/mode      the caller's own mode, run, whether the agent is on, and whether the caller may raise a mode
 *   PUT  /agent/mode      set a person's mode: Guide is a permission (owner or admin); anyone may set Answer for themselves
 *   POST /agent/stop      the dock's Stop: the caller drops to Answer; their screen hears it as the next event
 *   PUT  /agent/enabled   the global switch (owner or admin): off refuses every agent intent, and every refusal is logged
 * Mode changes and switch flips are audited. The agent itself can change none of these.
 */
export const ModeOut = z.object({ mode: z.enum(['answer', 'guide']), run: z.number().int(), set_by: z.string().nullable(), updated_at: z.string().nullable(), enabled: z.boolean(), may_raise: z.boolean() }).strict();
export const SetMode = z.object({ person: z.string().trim().toLowerCase().email(), mode: z.enum(['answer', 'guide']) }).strict();
export const Enabled = z.object({ enabled: z.boolean() }).strict();
export const ModeSaved = z.object({ mode: z.enum(['answer', 'guide']), run: z.number().int() }).strict();
const me = (req: Request) => (req.admin?.email ?? '').trim().toLowerCase();
const personOnly = (req: Request, res: Response) => {
  const c = callerOf(req);
  if (c.actor === 'agent') { res.status(403).json({ error: 'The agent cannot change its own mode or switch.' }); return null; }
  if (!me(req)) { res.status(403).json({ error: 'No signed-in person.' }); return null; }
  return c;
};

export function getStream(req: Request, res: Response): void {
  if (!me(req)) { res.status(403).json({ error: 'No signed-in person.' }); return; }
  const last = Number.parseInt(String(req.header('last-event-id') ?? ''), 10);
  const off = subscribe(me(req), res, Number.isFinite(last) && last >= 0 ? last : null);
  req.on('close', off);
}

export async function getMode(req: Request, res: Response): Promise<void> {
  try {
    const [row, enabled] = await Promise.all([modeRow(me(req)), agentEnabled()]);
    sendValidated(res, ModeOut, { ...row, enabled, may_raise: mayEditTargets(req.admin, callerOf(req).actor) }, 'admissions_ops_agent_mode');
  } catch (err) { logFailure('admissions_ops_agent_mode_failed', err); res.status(500).json({ error: 'The mode did not load.' }); }
}

export async function putMode(req: Request, res: Response): Promise<void> {
  const c = personOnly(req, res); if (!c) return;
  const b = SetMode.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? 'Send a person and a mode.' }); return; }
  const may = mayEditTargets(req.admin, c.actor);
  if (b.data.person !== me(req) && !may) { res.status(403).json({ error: 'Only an owner or admin sets the mode of another person.' }); return; }
  try {
    const r = await setMode(b.data.person, b.data.mode, c.onBehalfOf, may);
    if (!r.ok) { res.status(403).json({ error: 'Guide mode is a permission: an owner or admin turns it on.' }); return; }
    sendValidated(res, ModeSaved, { mode: r.mode, run: r.run }, 'admissions_ops_agent_mode_save');
  } catch (err) { logFailure('admissions_ops_agent_mode_save_failed', err); res.status(500).json({ error: 'The mode was not saved.' }); }
}

export async function postStop(req: Request, res: Response): Promise<void> {
  if (!personOnly(req, res)) return;
  try { sendValidated(res, ModeSaved, await stop(me(req)), 'admissions_ops_agent_stop'); }
  catch (err) { logFailure('admissions_ops_agent_stop_failed', err); res.status(500).json({ error: 'Stop did not go through. Try again.' }); }
}

export async function putEnabled(req: Request, res: Response): Promise<void> {
  const c = personOnly(req, res); if (!c) return;
  if (!mayEditTargets(req.admin, c.actor)) { res.status(403).json({ error: 'Only an owner or admin turns the agent on or off.' }); return; }
  const b = Enabled.safeParse(req.body);
  if (!b.success) { res.status(400).json({ error: 'Send enabled: true or false.' }); return; }
  try { sendValidated(res, Enabled, { enabled: await setAgentEnabled(b.data.enabled, c.onBehalfOf) }, 'admissions_ops_agent_enabled'); }
  catch (err) { logFailure('admissions_ops_agent_enabled_failed', err); res.status(500).json({ error: 'The switch was not saved.' }); }
}

const router = Router();
const gate = requireSection('admissions_ops');
router.get('/api/admin/admissions-ops/agent/stream', gate, getStream);
router.get('/api/admin/admissions-ops/agent/mode', gate, getMode);
router.put('/api/admin/admissions-ops/agent/mode', gate, putMode);
router.post('/api/admin/admissions-ops/agent/stop', gate, postStop);
router.put('/api/admin/admissions-ops/agent/enabled', gate, putEnabled);

export default router;
