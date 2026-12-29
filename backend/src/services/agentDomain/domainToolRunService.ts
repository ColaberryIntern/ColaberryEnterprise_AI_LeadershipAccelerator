/**
 * domainToolRunService: run a domain agent's tool and record WHO ran it (CC-20261203-q7dn).
 *
 * Ali, 2026-12-03: "should be a tool and then attached to the button and we should be able to
 * tell the difference between a human and machine running it."
 *
 * One path for both kinds of caller. The Run button on the agent page calls `runDomainTool` with
 * `{ kind: 'human', identity: <their email> }`; the agent's own runtime, when one exists, calls the
 * SAME function with `machineRunner(agentName)`. The tool itself is identical either way; the run
 * row is what tells them apart. The HTTP route can only ever send `human` (it takes the identity
 * from the verified token, never from the body), so a person cannot pass a run off as a machine's.
 *
 * ## Refusals, all before any row is written or any data is read
 *
 *   AgentNotFound       no ai_agents row for the id
 *   ToolNotRegistered   the tool is not on this agent's compiled list (domainAgentTools.ts)
 *   ToolNotGranted      not in the agent's tools_granted (the review console's grant)
 *   AgentDisabled       the agent is switched off
 *
 * These mirror `computeUsable` in agentEffectiveAccessService: a run is allowed exactly when the
 * tools page would say usable (for these read-only tools the ABAC level never blocks a read).
 *
 * ## Failure modes after the checks
 *
 * - The tool's own failure (database down): the tool returns an error payload, never throws, so
 *   the run is recorded with ok = false and the person sees "could not read".
 * - The run row cannot be written: the answer is still returned (the tool only read), with
 *   `recorded: false`, and the failure is logged with its class. Nothing retries the write: a
 *   second insert of the same run would be a duplicate record of one run.
 * - Sign-off (the review): ONLY an approver may record one. Ali, 2026-12-03, on BC 10572424454:
 *   "Approver for each Step 4 run of the curriculum health scan: Kes or me. Either of us can sign
 *   off a run." The list is the platform's one approver list, configuredApprovers()
 *   (TOOL_GRANT_APPROVERS; prod = Ali, Kes), not a second list that could drift from it. Anyone
 *   else is refused (NotApprover) before the run is even read. Compared case-insensitively.
 * - Review: once per run. The same verdict from the same reviewer again returns the run unchanged
 *   (idempotent); a different one is refused (AlreadyReviewed), so a verdict is never silently
 *   overwritten.
 * - Runs that belong to a batch (toolRunBatchService) are signed off with the batch, never one by one
 *   (PartOfBatch), and are left out of the run list, which they would fill.
 */
import AiAgent from '../../models/AiAgent';
import AgentDomainToolRun, { type ToolRunByKind, type ToolRunReviewVerdict } from '../../models/AgentDomainToolRun';
import { DOMAIN_AGENT_TOOLS, domainAgentToolNames } from './domainAgentTools';
import { configuredApprovers } from './approverConfiguration';
import { readCurriculumHealthSnapshots } from './scaffold/read_curriculum_health_snapshots/read_curriculum_health_snapshots.handler';
import { admissionsVisitorSignalsReader } from './scaffold/admissions_visitor_signals_reader/admissions_visitor_signals_reader.handler';
import { readTimerRegistryEntry } from './scaffold/read_timer_registry_entry/read_timer_registry_entry.handler';
import { designTokenDriftScan } from './scaffold/design_token_drift_scan/design_token_drift_scan.handler';
import { readTimerRunHistory } from './scaffold/read_timer_run_history/read_timer_run_history.handler';
import { readRunFailure } from './scaffold/read_run_failure/read_run_failure.handler';

/** The compiled executors, by tool name. Every name on DOMAIN_AGENT_TOOLS must have one (tested). */
export const DOMAIN_TOOL_EXECUTORS: Readonly<Record<string, (args: Record<string, unknown>) => Promise<string>>> = Object.freeze({
  read_curriculum_health_snapshots: (args: Record<string, unknown>) => readCurriculumHealthSnapshots(args),
  admissions_visitor_signals_reader: (args: Record<string, unknown>) => admissionsVisitorSignalsReader(args),
  read_timer_registry_entry: (args: Record<string, unknown>) => readTimerRegistryEntry(args),
  design_token_drift_scan: (args: Record<string, unknown>) => designTokenDriftScan(args),
  read_timer_run_history: (args: Record<string, unknown>) => readTimerRunHistory(args),
  read_run_failure: (args: Record<string, unknown>) => readRunFailure(args),
});

export interface ToolRunner { kind: ToolRunByKind; identity: string }

/** The identity a machine caller records: which software ran it, on behalf of which agent. */
export const machineRunner = (agentName: string, software = 'agent_runtime'): ToolRunner =>
  ({ kind: 'machine', identity: `${software}:${agentName}` });

export type DomainToolRunErrorClass =
  | 'AgentNotFound' | 'ToolNotRegistered' | 'ToolNotGranted' | 'AgentDisabled'
  | 'ValidationError' | 'RunNotFound' | 'AlreadyReviewed' | 'NotApprover'
  // Batches only (toolRunBatchService.ts).
  | 'NoBatchTask' | 'BatchNotFound' | 'BatchNotReviewable' | 'PartOfBatch' | 'SourceCommitUnknown';

export class DomainToolRunError extends Error {
  constructor(readonly errorClass: DomainToolRunErrorClass, message: string) { super(message); this.name = errorClass; }
}

export interface ToolRunView {
  id: string | null;
  tool_name: string;
  run_by: { kind: ToolRunByKind; identity: string; label: string };
  surface: string;
  ok: boolean;
  duration_ms: number;
  result: unknown;
  created_at: string;
  review: { verdict: ToolRunReviewVerdict; note: string | null; by: string; at: string } | null;
  recorded: boolean;
}

export interface DomainToolStatus {
  tool_name: string;
  description: string;
  granted: boolean;
  agent_enabled: boolean;
  runnable: boolean;
  /** Plain words for the button's disabled state; null when runnable. */
  why_not: string | null;
  /** Whether the CALLER may sign off a run of this tool. */
  can_sign_off: boolean;
  /** Who may sign off a run (the approver list), so everyone else can see who they are waiting for. */
  sign_off_by: string[];
  /** The arguments the tool cannot run without (its schema's `required`), so the page can ask for them. */
  required_inputs: string[];
}

/** Pure. May this person sign off a run? Only an approver (configuredApprovers), case-insensitive. */
export function isRunApprover(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const who = String(email ?? '').trim().toLowerCase();
  return who.length > 0 && configuredApprovers(env).includes(who);
}

/** Pure. How a run's runner reads on screen. */
export function runnerLabel(kind: ToolRunByKind, identity: string): string {
  return kind === 'human' ? `Person: ${identity}` : `Machine: ${identity}`;
}

export type AgentRow = { id: string; agent_name: string; enabled: boolean; tools_granted: string[] | null };

/** Pure. Why this agent may not run this tool, or null when it may. Same order as the refusals. */
export function refusalFor(agent: AgentRow, toolName: string): DomainToolRunError | null {
  if (!domainAgentToolNames(agent.agent_name).includes(toolName)) {
    return new DomainToolRunError('ToolNotRegistered', `${toolName} is not a tool built for ${agent.agent_name}.`);
  }
  if (!(agent.tools_granted ?? []).includes(toolName)) {
    return new DomainToolRunError('ToolNotGranted', 'Not granted yet: Ali or Kes grants it on the tool review console.');
  }
  if (!agent.enabled) return new DomainToolRunError('AgentDisabled', 'The agent is switched off, so its tools cannot run.');
  return null;
}

function toView(r: AgentDomainToolRun | (Record<string, unknown> & { id: string | null }), recorded = true): ToolRunView {
  const row = r as unknown as Record<string, any>;
  const at = (d: unknown) => (d ? new Date(d as string).toISOString() : new Date().toISOString());
  return {
    id: row.id ?? null,
    tool_name: row.tool_name,
    run_by: { kind: row.run_by_kind, identity: row.run_by_identity, label: runnerLabel(row.run_by_kind, row.run_by_identity) },
    surface: row.surface,
    ok: !!row.ok,
    duration_ms: Number(row.duration_ms) || 0,
    result: row.result ?? null,
    created_at: at(row.created_at),
    review: row.review_verdict ? { verdict: row.review_verdict, note: row.review_note ?? null, by: row.reviewed_by, at: at(row.reviewed_at) } : null,
    recorded,
  };
}

export async function loadAgent(agentId: string): Promise<AgentRow> {
  const agent = await AiAgent.findByPk(agentId);
  if (!agent) throw new DomainToolRunError('AgentNotFound', 'No such agent.');
  return agent as unknown as AgentRow;
}

/** The tools built for this agent, each with whether it can run now and, if not, why. */
export async function domainToolsFor(agentId: string, caller?: string): Promise<DomainToolStatus[]> {
  const agent = await loadAgent(agentId);
  const signOffBy = configuredApprovers();
  const canSignOff = isRunApprover(caller);
  const tools = Object.prototype.hasOwnProperty.call(DOMAIN_AGENT_TOOLS, agent.agent_name) ? DOMAIN_AGENT_TOOLS[agent.agent_name] : [];
  return tools.filter((t) => t.type === 'function').map((t) => {
    const name = (t as { function: { name: string; description?: string } }).function.name;
    const required = (t as { function: { parameters?: { required?: unknown } } }).function.parameters?.required;
    const refusal = refusalFor(agent, name);
    return {
      tool_name: name,
      description: (t as { function: { description?: string } }).function.description ?? '',
      granted: (agent.tools_granted ?? []).includes(name),
      agent_enabled: !!agent.enabled,
      runnable: refusal === null,
      why_not: refusal ? refusal.message : null,
      can_sign_off: canSignOff,
      sign_off_by: signOffBy,
      required_inputs: Array.isArray(required) ? required.filter((r): r is string => typeof r === 'string') : [],
    };
  });
}

/** Run one tool for one agent and record who ran it. Throws DomainToolRunError for a refusal only. */
export async function runDomainTool(input: {
  agentId: string; toolName: string; args?: Record<string, unknown>; runBy: ToolRunner; surface: string;
  /** Set only by toolRunBatchService: the batch this run is part of, and is signed off with. */
  batchId?: string;
}): Promise<ToolRunView> {
  const identity = String(input.runBy?.identity ?? '').trim();
  if (!identity || (input.runBy.kind !== 'human' && input.runBy.kind !== 'machine')) {
    throw new DomainToolRunError('ValidationError', 'A run needs a known runner: a human or a machine, with an identity.');
  }
  const agent = await loadAgent(input.agentId);
  const refusal = refusalFor(agent, input.toolName);
  if (refusal) throw refusal;
  const execute = DOMAIN_TOOL_EXECUTORS[input.toolName];
  if (!execute) throw new DomainToolRunError('ToolNotRegistered', `${input.toolName} has no executor.`);

  const started = Date.now();
  const raw = await execute(input.args ?? {});
  const duration_ms = Date.now() - started;
  let result: unknown;
  try { result = JSON.parse(raw); } catch { result = { error: 'Tool returned unreadable output' }; }
  const ok = !(result && typeof result === 'object' && 'error' in (result as object));
  const row = {
    agent_id: agent.id, tool_name: input.toolName, run_by_kind: input.runBy.kind, run_by_identity: identity,
    surface: input.surface, ok, duration_ms, result, ...(input.batchId ? { batch_id: input.batchId } : {}),
  };
  try {
    return toView(await AgentDomainToolRun.create(row));
  } catch (err: unknown) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'error', service: 'backend', event: 'domain_tool_run_not_recorded', outcome: 'partial',
      error_class: err instanceof Error ? err.constructor.name : 'UnknownError',
      context: { agent_id: agent.id, tool: input.toolName, run_by_kind: input.runBy.kind },
    }));
    return toView({ ...row, id: null }, false);
  }
}

/** The most recent runs of a tool on an agent, newest first. */
export async function listDomainToolRuns(agentId: string, toolName: string, limit = 20): Promise<ToolRunView[]> {
  const rows = await AgentDomainToolRun.findAll({
    where: { agent_id: agentId, tool_name: toolName, batch_id: null }, order: [['created_at', 'DESC']], limit: Math.min(Math.max(limit, 1), 100),
  });
  return rows.map((r) => toView(r));
}

/** A person's judgment of one run. Once per run; a repeat of the same judgment is a no-op. */
export async function reviewDomainToolRun(input: {
  agentId: string; runId: string; verdict: ToolRunReviewVerdict; note?: string | null; reviewer: string;
}): Promise<ToolRunView> {
  const reviewer = String(input.reviewer ?? '').trim();
  if (!reviewer) throw new DomainToolRunError('ValidationError', 'A review needs a reviewer.');
  if (!isRunApprover(reviewer)) {
    throw new DomainToolRunError('NotApprover', `Only ${configuredApprovers().join(' or ')} can sign off a run.`);
  }
  const run = await AgentDomainToolRun.findOne({ where: { id: input.runId, agent_id: input.agentId } });
  if (!run) throw new DomainToolRunError('RunNotFound', 'No such run on this agent.');
  if (run.batch_id) throw new DomainToolRunError('PartOfBatch', 'This run is part of a batch. Sign off the batch instead.');
  const settled = (r: AgentDomainToolRun): ToolRunView => {
    if (r.review_verdict === input.verdict && r.reviewed_by === reviewer) return toView(r);
    throw new DomainToolRunError('AlreadyReviewed', `This run was already reviewed by ${r.reviewed_by}.`);
  };
  if (run.review_verdict) return settled(run);
  // Conditional on still being unreviewed, so two reviewers at the same moment cannot both win.
  const [changed] = await AgentDomainToolRun.update(
    { review_verdict: input.verdict, review_note: input.note?.trim() || null, reviewed_by: reviewer, reviewed_at: new Date() },
    { where: { id: run.id, review_verdict: null } },
  );
  const now = await AgentDomainToolRun.findOne({ where: { id: run.id } });
  if (!now) throw new DomainToolRunError('RunNotFound', 'No such run on this agent.');
  return changed === 1 ? toView(now) : settled(now);
}
