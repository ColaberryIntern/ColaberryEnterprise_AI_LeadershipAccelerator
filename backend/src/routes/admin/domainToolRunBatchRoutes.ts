import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  getToolRunBatch, listToolRunBatches, reviewToolRunBatch, startToolRunBatch,
} from '../../services/agentDomain/toolRunBatchService';
import { fail, requireAgentToolRunner } from './domainToolRunRoutes';

/**
 * A domain agent runs one tool for a whole task, and an approver signs the batch off once
 * (change request 65be66d8, Ali 2026-12-29).
 *
 *   POST /api/admin/agents/:id/domain-tools/:tool/batches                 ask the agent to run the batch (202), or get the one running (200)
 *   GET  /api/admin/agents/:id/domain-tools/:tool/batches                 recent batches, without their reports
 *   GET  /api/admin/agents/:id/domain-tools/batches/:batchId              one batch with its report
 *   POST /api/admin/agents/:id/domain-tools/batches/:batchId/review       the one sign-off, APPROVERS ONLY (403 otherwise)
 *
 * Same gate as the single-run routes: a super admin, the agent's manager, or the verified builder of its
 * domain. Starting takes nothing from the body: which timers are read comes from the source, and the person
 * comes from the verified token. The runs are recorded as the machine's, the person as who asked.
 */
const router = Router();

const params = z.object({ id: z.string().uuid() });
const toolParams = params.extend({ tool: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/) });
const batchParams = params.extend({ batchId: z.string().uuid() });
const startBody = z.object({}).strict();
const reviewBody = z.object({ verdict: z.enum(['matches', 'does_not_match']), note: z.string().max(2000).optional() }).strict();

const invalid = (res: Response) => { res.status(400).json({ error: 'Invalid request', error_class: 'ValidationError' }); };

router.post('/api/admin/agents/:id/domain-tools/:tool/batches', requireAgentToolRunner(), async (req, res) => {
  const p = toolParams.safeParse(req.params);
  if (!p.success || !startBody.safeParse(req.body ?? {}).success) { invalid(res); return; }
  try {
    const { batch, started } = await startToolRunBatch({ agentId: p.data.id, toolName: p.data.tool, startedBy: req.admin!.email });
    res.status(started ? 202 : 200).json({ batch, started });
  } catch (e) { fail(res, e, 'domain_tool_batch_start_failed'); }
});

router.get('/api/admin/agents/:id/domain-tools/:tool/batches', requireAgentToolRunner(), async (req, res) => {
  const p = toolParams.safeParse(req.params);
  if (!p.success) { invalid(res); return; }
  try { res.json({ batches: await listToolRunBatches(p.data.id, p.data.tool, req.admin!.email) }); } catch (e) { fail(res, e, 'domain_tool_batches_list_failed'); }
});

router.get('/api/admin/agents/:id/domain-tools/batches/:batchId', requireAgentToolRunner(), async (req, res) => {
  const p = batchParams.safeParse(req.params);
  if (!p.success) { invalid(res); return; }
  try { res.json({ batch: await getToolRunBatch(p.data.id, p.data.batchId, req.admin!.email) }); } catch (e) { fail(res, e, 'domain_tool_batch_read_failed'); }
});

router.post('/api/admin/agents/:id/domain-tools/batches/:batchId/review', requireAgentToolRunner(), async (req, res) => {
  const p = batchParams.safeParse(req.params);
  const b = reviewBody.safeParse(req.body ?? {});
  if (!p.success || !b.success) { invalid(res); return; }
  try {
    res.json({ batch: await reviewToolRunBatch({ agentId: p.data.id, batchId: p.data.batchId, verdict: b.data.verdict, note: b.data.note, reviewer: req.admin!.email }) });
  } catch (e) { fail(res, e, 'domain_tool_batch_review_failed'); }
});

export default router;
