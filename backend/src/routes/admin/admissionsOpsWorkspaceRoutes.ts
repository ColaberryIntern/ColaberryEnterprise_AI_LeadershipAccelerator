import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireSection } from '../../middlewares/authMiddleware';
import { buildWorkspace } from '../../services/admissionsOps/agentWorkspace/workspace';
import { logFailure, sendValidated } from '../campusRoutes';

/**
 * The Ask AURA workspace (AO9.2), under /api/admin/admissions-ops (requireSection).
 *   GET /agent/workspace   the request library, the signed-in person's last agent run as a trail, the ten-step
 *                          investigation from what that run read, what the agent did today, and the five levels.
 *                          Built from the audit log only.
 */
const Iso = z.string().datetime({ offset: true });
export const WorkspaceOut = z.object({
  library: z.array(z.object({ area: z.string(), requests: z.array(z.object({ text: z.string(), action: z.string(), screen: z.string(), level: z.number().int().nullable(), available: z.boolean() }).strict()) }).strict()),
  trail: z.array(z.object({ n: z.number().int(), at: Iso, screen: z.string().nullable(), action: z.string().nullable(), label: z.string(), intent: z.string(), outcome: z.string(),
    reason: z.string().nullable(), mode: z.string(), records: z.number().int() }).strict()),
  investigation: z.array(z.object({ n: z.number().int(), label: z.string(), state: z.enum(['checked', 'not_checked']), systems: z.array(z.string()), note: z.string().nullable() }).strict()).length(10),
  today: z.array(z.object({ action: z.string(), label: z.string(), first_at: Iso, n: z.number().int(), outcome: z.string() }).strict()),
  levels: z.array(z.object({ level: z.number().int(), name: z.string(), what: z.string() }).strict()).length(5),
  run_started: Iso.nullable(),
}).strict();

export async function getWorkspace(req: Request, res: Response): Promise<void> {
  const me = (req.admin?.email ?? '').trim().toLowerCase();
  if (!me) { res.status(403).json({ error: 'No signed-in person.' }); return; }
  try { sendValidated(res, WorkspaceOut, await buildWorkspace(me, new Date()), 'admissions_ops_agent_workspace'); }
  catch (err) { logFailure('admissions_ops_agent_workspace_failed', err); res.status(500).json({ error: 'The workspace did not load.' }); }
}

const router = Router();
router.get('/api/admin/admissions-ops/agent/workspace', requireSection('admissions_ops'), getWorkspace);

export default router;
