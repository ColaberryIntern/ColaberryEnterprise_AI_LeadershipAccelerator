import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { FAILURE_SOURCES } from '../../services/platformOperations/failuresTypes';
import { requireAdmin } from '../../middlewares/authMiddleware';
import { requireAgentManagerOrAdmin } from '../../middlewares/agentManagerAuthMiddleware';
import { logAuthFailure } from '../../middlewares/authFailureLog';
import { isVerifiedDomainBuilderOfAgent } from '../../services/agentDomain/domainBuilderAgentAccess';
import {
  DomainToolRunError, domainToolsFor, listDomainToolRuns, reviewDomainToolRun, runDomainTool,
  type DomainToolRunErrorClass,
} from '../../services/agentDomain/domainToolRunService';

/**
 * Run a domain agent's tool from its page, and see who ran it (CC-20261203-q7dn).
 *
 *   GET  /api/admin/agents/:id/domain-tools                       the tools built for this agent, runnable or why not
 *   POST /api/admin/agents/:id/domain-tools/:tool/runs            run it, as the signed-in PERSON
 *   GET  /api/admin/agents/:id/domain-tools/:tool/runs            recent runs, each marked person or machine
 *   POST /api/admin/agents/:id/domain-tools/runs/:runId/review    sign-off, once per run, APPROVERS ONLY (403 otherwise)
 *
 * ## Who may, and why this has its own gate
 *
 * A platform super admin, the agent's manager (reporting chain), or the verified builder of its
 * domain. The builder is the person step 4 is for: "the agent does it, and you watch".
 *
 * `requireAgentManagerOrDomainBuilder` is NOT reused, on purpose: it admits a builder on GET only,
 * and its roster test pins that. Running a tool records a row, so it is a POST. Rather than
 * loosening that gate for every route that uses it, this module has a gate of its own that is
 * reachable only from these four routes and the four batch routes in domainToolRunBatchRoutes.ts, and the only things it lets a builder do are: run a
 * tool that is already registered, granted and enabled for the agent (all read-only today), and
 * record a verdict on a run. It cannot grant, enable, or change the agent.
 *
 * ## Person or machine
 *
 * These routes only ever record `human`, with the identity taken from the verified token. Nothing
 * in the body can name the runner, so a person cannot record a run as a machine's. Machine runs
 * come from the agent runtime calling `runDomainTool` directly with `machineRunner(...)`.
 */
const router = Router();

const params = z.object({ id: z.string().uuid() });
const toolParams = params.extend({ tool: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/) });
const runParams = params.extend({ runId: z.string().uuid() });
// strict: an unexpected key (e.g. someone trying `run_by`) is a 400, not silently dropped.
// `timer` is read_timer_registry_entry's one input (CC-20261210-b9e0); the same shape the tool's own
// resolveTimer accepts, so a bad name is a 400 here rather than a recorded failed run.
// read_timer_run_history takes the same `timer`. `source` + `failure_id` are read_run_failure's
// inputs (CC-20261221-wbaz), validated to the shape its resolveFailureArgs accepts.
const runBody = z.object({
  args: z.object({
    limit: z.number().int().min(1).max(100).optional(),
    timer: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/).optional(),
    source: z.enum(FAILURE_SOURCES).optional(),
    failure_id: z.string().trim().uuid().optional(),
  }).strict().optional(),
}).strict();
const reviewBody = z.object({ verdict: z.enum(['matches', 'does_not_match']), note: z.string().max(2000).optional() }).strict();
const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() });

const STATUS: Record<DomainToolRunErrorClass, number> = {
  AgentNotFound: 404, RunNotFound: 404, ToolNotRegistered: 404,
  ToolNotGranted: 409, AgentDisabled: 409, AlreadyReviewed: 409, ValidationError: 400, NotApprover: 403,
  NoBatchTask: 404, BatchNotFound: 404, BatchNotReviewable: 409, PartOfBatch: 409, SourceCommitUnknown: 409,
};

/** Super admin, manager, or verified domain builder of THIS agent. Fails closed and logs. */
export function requireAgentToolRunner() {
  return function agentToolRunnerGate(req: Request, res: Response, next: NextFunction): void {
    requireAdmin(req, res, async (err?: unknown) => {
      if (err) { next(err); return; }
      if (!req.admin) return;
      if (req.admin.role === 'super_admin') { next(); return; }
      const parsed = params.safeParse(req.params);
      if (!parsed.success) { res.status(400).json({ error: 'Invalid agent id' }); return; }
      let isBuilder = false;
      try {
        isBuilder = await isVerifiedDomainBuilderOfAgent(req.admin.email, parsed.data.id);
      } catch (builderErr) {
        logAuthFailure('agent_tool_runner_builder_lookup_failed', builderErr, 'admin', req.ip, req);
      }
      if (isBuilder) { req.agentDomainBuilderEmail = req.admin.email; next(); return; }
      requireAgentManagerOrAdmin()(req, res, next);
    });
  };
}

/** One refusal or failure as an HTTP answer. Shared with domainToolRunBatchRoutes. */
export function fail(res: Response, err: unknown, event: string): void {
  if (err instanceof DomainToolRunError) { res.status(STATUS[err.errorClass]).json({ error: err.message, error_class: err.errorClass }); return; }
  const error_class = err instanceof Error ? err.constructor.name : 'UnknownError';
  console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'error', service: 'backend', event, outcome: 'failure', error_class }));
  // 503 when the run table is missing (boot could not create it); 500 otherwise. Never the raw error.
  const missing = err instanceof Error && /agent_domain_tool_run/.test(err.message) && /does not exist/.test(err.message);
  res.status(missing ? 503 : 500).json({ error: missing ? 'Tool runs are not available yet.' : 'Could not complete that.', error_class });
}

router.get('/api/admin/agents/:id/domain-tools', requireAgentToolRunner(), async (req, res) => {
  const p = params.safeParse(req.params);
  if (!p.success) { res.status(400).json({ error: 'Invalid agent id' }); return; }
  try { res.json({ tools: await domainToolsFor(p.data.id, req.admin!.email) }); } catch (e) { fail(res, e, 'domain_tools_list_failed'); }
});

router.post('/api/admin/agents/:id/domain-tools/:tool/runs', requireAgentToolRunner(), async (req, res) => {
  const p = toolParams.safeParse(req.params);
  const b = runBody.safeParse(req.body ?? {});
  if (!p.success || !b.success) { res.status(400).json({ error: 'Invalid request', error_class: 'ValidationError' }); return; }
  try {
    const run = await runDomainTool({
      agentId: p.data.id, toolName: p.data.tool, args: b.data.args ?? {},
      runBy: { kind: 'human', identity: req.admin!.email }, surface: 'agent_page_run_button',
    });
    res.status(201).json({ run });
  } catch (e) { fail(res, e, 'domain_tool_run_failed'); }
});

router.get('/api/admin/agents/:id/domain-tools/:tool/runs', requireAgentToolRunner(), async (req, res) => {
  const p = toolParams.safeParse(req.params);
  const q = listQuery.safeParse(req.query);
  if (!p.success || !q.success) { res.status(400).json({ error: 'Invalid request', error_class: 'ValidationError' }); return; }
  try { res.json({ runs: await listDomainToolRuns(p.data.id, p.data.tool, q.data.limit ?? 20) }); } catch (e) { fail(res, e, 'domain_tool_runs_list_failed'); }
});

router.post('/api/admin/agents/:id/domain-tools/runs/:runId/review', requireAgentToolRunner(), async (req, res) => {
  const p = runParams.safeParse(req.params);
  const b = reviewBody.safeParse(req.body ?? {});
  if (!p.success || !b.success) { res.status(400).json({ error: 'Invalid request', error_class: 'ValidationError' }); return; }
  try {
    res.json({ run: await reviewDomainToolRun({ agentId: p.data.id, runId: p.data.runId, verdict: b.data.verdict, note: b.data.note, reviewer: req.admin!.email }) });
  } catch (e) { fail(res, e, 'domain_tool_run_review_failed'); }
});

export default router;
