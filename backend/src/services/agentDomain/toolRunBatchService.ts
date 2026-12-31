/**
 * toolRunBatchService: the agent runs one tool for a whole task in one go, and an approver signs the
 * batch off once.
 *
 * Ali, 2026-12-29, on change request 65be66d8 (BC 10637896637): for Ellis task 1 the agent makes the runs
 * itself, as one batch, with one named sign-off for the batch. Before this a person made all 213 runs by
 * hand and each needed its own sign-off. The ruling covers READ-ONLY tools: every tool in BATCH_TASKS must
 * be one, and the list is code, so adding a tool to it is a reviewed change.
 *
 * Every run goes through runDomainTool, so the grant, the off switch and the record are the same as for a
 * single run, and each is recorded as the machine's. The person who asked is on the batch (`started_by`).
 *
 * ## Failure modes
 *
 * - Two starts at once: the partial unique index lets one in; the other gets the running batch back.
 * - The agent is switched off or loses the grant half way: the next run is refused and the batch is `failed`.
 * - A read errors, or its run row cannot be written: the batch still completes, that timer answers "cannot
 *   tell", and the batch cannot be signed as matching. Nothing is retried: start a new batch.
 * - The process stops half way (a deploy): the row stays `running`. The next start after STALE_MS marks it
 *   `failed` (Interrupted) and begins again. A late finisher cannot overwrite that: it updates only a row
 *   that is still `running`.
 * - The image does not know its commit: refused (SourceCommitUnknown). The criterion is "the run records
 *   the commit", so a batch without one would be evidence of nothing.
 * - Not handled: whether the answers are right. That is the sign-off, against the key Ali and Kes hold. The
 *   key is not in this repository.
 */
import { Op, UniqueConstraintError } from 'sequelize';
import AgentDomainToolRun, { type ToolRunReviewVerdict } from '../../models/AgentDomainToolRun';
import AgentDomainToolRunBatch, { type ToolRunBatchStatus } from '../../models/AgentDomainToolRunBatch';
import { SCHEDULER_REGISTRY_SCAN } from '../../data/platformOperations/schedulerRegistryScan';
import { TIMER_SCAN } from '../../data/platformOperations/timerScan';
import { getFleetPanels } from '../platformOperations/fleetService';
import { buildTimerRunPlan } from '../platformOperations/timerWatch/timerRunPlan';
import { buildTimerWatchReport, type TimerWatchReport } from '../platformOperations/timerWatch/timerWatchReport';
import type { TimerRead } from '../platformOperations/timerWatch/timerWatched';
import type { TimerRunPlan } from '../platformOperations/timerWatch/timerWatchTypes';
import { configuredApprovers } from './approverConfiguration';
import { DomainToolRunError, isRunApprover, loadAgent, machineRunner, refusalFor, runDomainTool } from './domainToolRunService';

/** The tools a batch may run, and the step 4 story each batch is evidence for. Read-only tools only. */
export const BATCH_TASKS: Readonly<Record<string, string>> = Object.freeze({
  read_timer_registry_entry: 'platform.CAP.scheduler_liveness_watch.L4-AGENT-WATCHED',
});

export const STALE_MS = 10 * 60_000;
const SURFACE = 'agent_batch';

export interface ToolRunBatchView {
  id: string;
  tool_name: string;
  task_id: string;
  source_commit: string;
  status: ToolRunBatchStatus;
  started_by: string;
  planned_runs: number;
  runs_done: number;
  failure_class: string | null;
  created_at: string;
  finished_at: string | null;
  review: { verdict: ToolRunReviewVerdict; note: string | null; by: string; at: string } | null;
  can_sign_off: boolean;
  sign_off_by: string[];
  /** Only on a single batch, never in the list. */
  report?: TimerWatchReport | null;
}

/** The commit this image was built from (backend/Dockerfile), or null when the image does not know. */
export function sourceCommit(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = String(env.SOURCE_COMMIT ?? '').trim();
  return /^[0-9a-f]{7,40}$/i.test(v) ? v : null;
}

function log(level: 'info' | 'error', event: string, outcome: string, context: Record<string, unknown>, err?: unknown): void {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(), level, service: 'backend', event, outcome,
    ...(err === undefined ? {} : { error_class: errorClassOf(err) }), context,
  }));
}

const errorClassOf = (err: unknown): string =>
  (err instanceof DomainToolRunError ? err.errorClass : err instanceof Error ? err.constructor.name : 'UnknownError');

async function toView(b: AgentDomainToolRunBatch, caller: string | undefined, withReport: boolean): Promise<ToolRunBatchView> {
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    id: b.id, tool_name: b.tool_name, task_id: b.task_id, source_commit: b.source_commit, status: b.status,
    started_by: b.started_by, planned_runs: b.planned_runs,
    runs_done: await AgentDomainToolRun.count({ where: { batch_id: b.id } }),
    failure_class: b.failure_class ?? null, created_at: iso(b.created_at) as string, finished_at: iso(b.finished_at),
    review: b.review_verdict ? { verdict: b.review_verdict, note: b.review_note ?? null, by: b.reviewed_by as string, at: iso(b.reviewed_at) as string } : null,
    can_sign_off: isRunApprover(caller), sign_off_by: configuredApprovers(),
    ...(withReport ? { report: (b.report as TimerWatchReport | undefined) ?? null } : {}),
  };
}

function requireBatchTask(toolName: string): string {
  if (!Object.prototype.hasOwnProperty.call(BATCH_TASKS, toolName)) {
    throw new DomainToolRunError('NoBatchTask', `${toolName} has no batch task.`);
  }
  return BATCH_TASKS[toolName];
}

/** Make every run in the plan, then write the report. Exported for tests; callers use startToolRunBatch. */
export async function executeBatch(batchId: string, agent: { id: string; agent_name: string }, toolName: string, plan: TimerRunPlan): Promise<void> {
  const started = Date.now();
  const context = { batch_id: batchId, agent_id: agent.id, tool: toolName };
  const finish = (fields: { status: ToolRunBatchStatus; report?: unknown; failure_class?: string }) =>
    AgentDomainToolRunBatch.update({ ...fields, finished_at: new Date() }, { where: { id: batchId, status: 'running' } });
  try {
    const reads = new Map<string, TimerRead>();
    // One at a time, on purpose: a couple of hundred short reads need no share of the pool beyond one connection.
    for (const timer of plan.look_ups) {
      const run = await runDomainTool({
        agentId: agent.id, toolName, args: { timer }, runBy: machineRunner(agent.agent_name), surface: SURFACE, batchId,
      });
      reads.set(timer, { run_id: run.id, read_at: run.created_at, output: run.result as TimerRead['output'] });
    }
    const { coverage } = await getFleetPanels();
    const report = buildTimerWatchReport(plan, reads, { sites: coverage.timer_sites, unwatched: coverage.untracked_sites });
    await finish({ status: 'complete', report });
    log('info', 'domain_tool_batch_finished', report.failed_reads.length ? 'partial' : 'success', { ...context, runs: reads.size, failed_reads: report.failed_reads.length, duration_ms: Date.now() - started });
  } catch (err: unknown) {
    log('error', 'domain_tool_batch_failed', 'failure', { ...context, duration_ms: Date.now() - started }, err);
    try {
      await finish({ status: 'failed', failure_class: errorClassOf(err) });
    } catch (e: unknown) {
      // The row stays `running` and is marked Interrupted by the next start after STALE_MS.
      log('error', 'domain_tool_batch_not_closed', 'failure', context, e);
    }
  }
}

/** Start a batch, or return the one already running. Answers as soon as the batch exists; the runs follow. */
export async function startToolRunBatch(input: { agentId: string; toolName: string; startedBy: string }): Promise<{ batch: ToolRunBatchView; started: boolean }> {
  const startedBy = String(input.startedBy ?? '').trim();
  if (!startedBy) throw new DomainToolRunError('ValidationError', 'A batch needs the person who started it.');
  const taskId = requireBatchTask(input.toolName);
  const agent = await loadAgent(input.agentId);
  const refusal = refusalFor(agent, input.toolName);
  if (refusal) throw refusal;
  const commit = sourceCommit();
  if (!commit) throw new DomainToolRunError('SourceCommitUnknown', 'This server does not know which commit it was built from, so a batch could not record it.');
  const plan = buildTimerRunPlan(TIMER_SCAN.sites, SCHEDULER_REGISTRY_SCAN);

  const running = { agent_id: agent.id, tool_name: input.toolName, status: 'running' as const };
  await AgentDomainToolRunBatch.update(
    { status: 'failed', failure_class: 'Interrupted', finished_at: new Date() },
    { where: { ...running, created_at: { [Op.lt]: new Date(Date.now() - STALE_MS) } } },
  );
  let batch: AgentDomainToolRunBatch;
  try {
    batch = await AgentDomainToolRunBatch.create({ ...running, task_id: taskId, source_commit: commit, started_by: startedBy, planned_runs: plan.look_ups.length });
  } catch (err: unknown) {
    if (!(err instanceof UniqueConstraintError)) throw err;
    const already = await AgentDomainToolRunBatch.findOne({ where: running });
    if (!already) throw err; // it finished in between; the caller may simply start again
    return { batch: await toView(already, startedBy, false), started: false };
  }
  void executeBatch(batch.id, agent, input.toolName, plan); // cannot reject: it catches and records its own failure
  return { batch: await toView(batch, startedBy, false), started: true };
}

/** The most recent batches, newest first, without their reports. */
export async function listToolRunBatches(agentId: string, toolName: string, caller?: string): Promise<ToolRunBatchView[]> {
  requireBatchTask(toolName);
  const rows = await AgentDomainToolRunBatch.findAll({
    where: { agent_id: agentId, tool_name: toolName }, attributes: { exclude: ['report'] }, order: [['created_at', 'DESC']], limit: 10,
  });
  return Promise.all(rows.map((r) => toView(r, caller, false)));
}

async function loadBatch(agentId: string, batchId: string): Promise<AgentDomainToolRunBatch> {
  const batch = await AgentDomainToolRunBatch.findOne({ where: { id: batchId, agent_id: agentId } });
  if (!batch) throw new DomainToolRunError('BatchNotFound', 'No such batch on this agent.');
  return batch;
}

export async function getToolRunBatch(agentId: string, batchId: string, caller?: string): Promise<ToolRunBatchView> {
  return toView(await loadBatch(agentId, batchId), caller, true);
}

/** An approver's one judgment of the whole batch. A repeat of the same judgment is a no-op. */
export async function reviewToolRunBatch(input: {
  agentId: string; batchId: string; verdict: ToolRunReviewVerdict; note?: string | null; reviewer: string;
}): Promise<ToolRunBatchView> {
  const reviewer = String(input.reviewer ?? '').trim();
  const note = input.note?.trim() || null;
  if (!isRunApprover(reviewer)) {
    throw new DomainToolRunError('NotApprover', `Only ${configuredApprovers().join(' or ')} can sign off a batch.`);
  }
  if (input.verdict === 'does_not_match' && !note) throw new DomainToolRunError('ValidationError', 'Say what does not match.');
  const batch = await loadBatch(input.agentId, input.batchId);
  const settled = (b: AgentDomainToolRunBatch) => {
    if (b.review_verdict === input.verdict && b.reviewed_by === reviewer) return toView(b, reviewer, true);
    throw new DomainToolRunError('AlreadyReviewed', `This batch was already signed off by ${b.reviewed_by}.`);
  };
  if (batch.review_verdict) return settled(batch);
  if (batch.status !== 'complete') throw new DomainToolRunError('BatchNotReviewable', 'Only a complete batch can be signed off.');
  const failed = (batch.report as TimerWatchReport | null)?.failed_reads?.length ?? 0;
  if (input.verdict === 'matches' && failed > 0) {
    throw new DomainToolRunError('BatchNotReviewable', `${failed} reads failed, so this batch cannot be signed as matching. Run a new batch.`);
  }
  // Conditional on still being unreviewed, so two approvers at the same moment cannot both win.
  const [changed] = await AgentDomainToolRunBatch.update(
    { review_verdict: input.verdict, review_note: note, reviewed_by: reviewer, reviewed_at: new Date() },
    { where: { id: batch.id, review_verdict: null } },
  );
  const now = await loadBatch(input.agentId, input.batchId);
  return changed === 1 ? toView(now, reviewer, true) : settled(now);
}
