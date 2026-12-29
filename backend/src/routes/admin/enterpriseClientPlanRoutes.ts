/**
 * Admin, one Enterprise client's build plan (2026-12-29): read it, add kickoff notes and confirmed decisions, build it
 * again, approve it, rebuild the hosted pages. Every route needs an admin; approving a plan and rebuilding pages (which
 * costs money) are Ali's alone, by the same rule that guards sending a proposal. The work is in clientPlanActions.ts.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { isCoryAuthorizedIdentity, requireAdmin } from '../../middlewares/authMiddleware';
import {
  approveClientPlan, clientPlanReview, ClientPlanRefused, rebuildClientPages, startClientPlan, updateClientPlanNotes,
} from '../../services/enterpriseIntake/clientPlan/clientPlanActions';

const router = Router();
const BASE = '/api/admin/enterprise-clients/:id/plan';

export const notesSchema = z.object({
  kickoff: z.string().max(60_000).default(''),
  decisions: z.array(z.object({ question: z.string().trim().min(1).max(500), answer: z.string().trim().min(1).max(4_000) }).strict()).max(50).default([]),
}).strict();
const approveSchema = z.object({
  expectedSha: z.string().regex(/^[0-9a-f]{64}$/),
  acknowledgeFlags: z.array(z.string().max(40)).max(20).default([]),
}).strict();

function requireAli(req: Request, res: Response, next: NextFunction): void {
  if (isCoryAuthorizedIdentity(req.admin)) return next();
  res.status(403).json({ error: "Only Ali can approve a client's plan or rebuild their pages." });
}

/** Run one action; a refusal becomes its own status and sentence. */
const handle = (action: (req: Request, id: string) => Promise<{ status?: number; body: unknown }>) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success) { res.status(404).json({ error: 'No such client' }); return; }
      const out = await action(req, id.data);
      res.set('Cache-Control', 'no-store').status(out.status ?? 200).json(out.body);
    } catch (err) {
      if (err instanceof ClientPlanRefused) {
        res.status(err.status).json({ error: err.message, code: err.code, ...(err.flags ? { flags: err.flags } : {}) });
      } else if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'Check what you entered.', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
      } else if ([409, 503].includes((err as { status?: number })?.status ?? 0)) {
        res.status((err as { status: number }).status).json({ error: (err as Error).message, code: (err as { error_class?: string }).error_class });
      } else next(err);
    }
  };

router.get(BASE, requireAdmin, handle(async (_req, id) => ({ body: { plan: await clientPlanReview(id) } })));
router.put(`${BASE}/notes`, requireAdmin, handle(async (req, id) => ({ body: { notes: await updateClientPlanNotes(id, notesSchema.parse(req.body ?? {})) } })));
router.post(`${BASE}/generate`, requireAdmin, handle(async (_req, id) => { await startClientPlan(id); return { status: 202, body: { started: true } }; }));
router.post(`${BASE}/approve`, requireAdmin, requireAli, handle(async (req, id) => ({
  body: await approveClientPlan(id, { ...approveSchema.parse(req.body ?? {}), by: String(req.admin?.email || 'admin') }),
})));
router.post(`${BASE}/rebuild-pages`, requireAdmin, requireAli, handle(async (_req, id) => ({ status: 202, body: await rebuildClientPages(id) })));

export default router;
