/**
 * clientPlanGenerate - write a client's full build plan from every source, and HOLD it for Ali.
 *
 * It saves a DRAFT and stops: no publish, no tasks, no pages, no message to the client. Their portal keeps showing the
 * published demo plan until a person approves this one (clientPlanActions.ts).
 *
 * HOW IT FAILS. A run is claimed (clientPlanStore.ts), takes several minutes and is never awaited by the sweep. A
 * failure is stored with its class on the intake and tried again an hour later, at most three automatic tries, then Ali
 * gets one alert. A crash leaves the claim to go stale after 45 minutes. A run that lost its claim discards its result.
 * NOT HANDLED: a model outage longer than those tries; the button on the client page starts another.
 */
import path from 'path';
import { randomUUID } from 'crypto';
import { Op } from 'sequelize';
import EnterpriseIntake, { type ClientFile } from '../../../models/EnterpriseIntake';
import type ProjectUnderstandingRecord from '../../../models/ProjectUnderstandingRecord';
import type { RejectedItemRecord } from '../../../models/ProjectUnderstandingRecord';
import type { BuildPlan } from '../../sbp/planContract';
import { blockingViolations, type GateResult } from '../../sbp/planGate';
import type { ProjectUnderstanding } from '../../delivery/projectUnderstanding';
import { clientFilesDir } from '../clientFileBytes';
import { extractClientFileText, looksGarbled } from '../clientFileExtract';
import { researchText } from '../enterpriseClientFileResearch';
import { engagementOf } from '../enterpriseEngagement';
import { MAX_RESEARCH_ATTEMPTS } from '../researchClaim';
import { buildClientPlanSources, type ClientPlanSources } from './clientPlanSources';
import { checkClientPlan, type PlanFlag } from './clientPlanChecks';
import { claimClientPlan, finishClientPlan, holdClientPlanClaim, planNotesOf, planRunning, planStateOf, MAX_AUTO_ATTEMPTS, type ClientPlanState } from './clientPlanStore';

/** Only interviews this recent are planned automatically; the button works for any. */
export const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
export const RETRY_AFTER_MS = 60 * 60 * 1000;
const MAX_FILE_CHARS = 400_000;
const EXTRACT_TIMEOUT_MS = 60_000;

const log = (event: string, outcome: 'success' | 'failure' | 'partial', context: Record<string, unknown>, error_class?: string) =>
  (outcome === 'failure' ? console.error : console.log)(JSON.stringify({
    timestamp: new Date().toISOString(), level: outcome === 'failure' ? 'error' : 'info', service: 'enterprise-client-plan',
    event, outcome, ...(error_class ? { error_class } : {}), context,
  }));

export interface ClientPlanDraft { plan: BuildPlan; gate: GateResult; model: string; attempts: number; flags: PlanFlag[]; report: ClientPlanSources['report'] }

/**
 * Sources in, checked plan out. Writes no plan, intake, task or run row (the model calls record their own cost), so it
 * is safe to call anywhere, production included. No projectId goes to the generator: that would open a project lookup.
 */
export async function draftClientPlan(
  sources: ClientPlanSources, context: { heldBack: string[]; openQuestions: string[]; enrollmentId?: string | null },
): Promise<ClientPlanDraft> {
  const { decomposeBuild } = await import('../../sbp/decomposeService');
  const { gateAndRepair } = await import('../../sbp/planRepair');
  const { scopeAgents, agentScopingEnabledFor } = await import('../../sbp/scopeAgents');
  const { tierTargets } = await import('../../sbp/buildTiers');
  const { stagedGenerationEnabled } = await import('../../sbp/stagedGeneration');
  const { env } = await import('../../../config/env');
  const correlationId = randomUUID();
  const made = await decomposeBuild({
    brief: sources.brief, document: sources.document, targets: tierTargets('project'), staged: stagedGenerationEnabled(), correlationId,
  });
  const repaired = await gateAndRepair(made.plan, `${sources.brief}\n${sources.document}`, { client: made.client, model: made.model, correlationId });
  const plan = agentScopingEnabledFor(context.enrollmentId, env.sbpAgentScoping)
    ? (await scopeAgents(repaired.plan, { client: made.client, correlationId })).plan
    : repaired.plan;
  return {
    plan, gate: repaired.gate, model: made.model, attempts: made.attempts, report: sources.report,
    flags: checkClientPlan({
      plan, blocking: blockingViolations(repaired.gate.violations).map((v) => v.message), report: sources.report,
      heldBack: context.heldBack, openQuestions: context.openQuestions, said: sources.said, research: sources.research,
    }),
  };
}

/** Each file's own part of the stored text. A PDF stored as split letters, or with no text, is read again from disk. */
export async function clientFileTexts(intakeId: string, files: ClientFile[], stored: string): Promise<Array<{ name: string; text: string; readable: boolean }>> {
  const marks: Array<{ start: number; body: number } | null> = [];
  let from = 0;
  for (const f of files) {
    const mark = `--- ${f.name} ---\n`;
    const start = f.chars > 0 ? stored.indexOf(mark, from) : -1;
    marks.push(start < 0 ? null : { start, body: start + mark.length });
    if (start >= 0) from = start + mark.length;
  }
  const out: Array<{ name: string; text: string; readable: boolean }> = [];
  for (const [k, f] of files.entries()) {
    const next = marks.slice(k + 1).find((m) => m)?.start ?? stored.length;
    let text = marks[k] ? stored.slice(marks[k]!.body, next).trim() : '';
    if (!text || looksGarbled(text)) {
      try {
        const again = await extractClientFileText(path.join(clientFilesDir(), intakeId, `${f.id}${f.ext}`), f.ext as Parameters<typeof extractClientFileText>[1], MAX_FILE_CHARS, EXTRACT_TIMEOUT_MS);
        if (again.trim()) text = again.trim();
      } catch (err) {
        log('enterprise_client_plan_file_unreadable', 'failure', { intake_id: intakeId, file_id: f.id, message: String((err as Error)?.message || err).slice(0, 200) }, 'ParseFailed');
      }
    }
    out.push({ name: f.name, text, readable: Boolean(text) && !looksGarbled(text) });
  }
  return out;
}

interface PlanTarget { intake: EnterpriseIntake; record: ProjectUnderstandingRecord; projectId: string; enrollmentId: string | null }

/** The project this client's demo runs in, or null when none was started. */
export async function clientPlanTarget(intake: EnterpriseIntake): Promise<PlanTarget | null> {
  if (!intake.understanding_id) return null;
  const { default: Understanding } = await import('../../../models/ProjectUnderstandingRecord');
  const record = await Understanding.findByPk(intake.understanding_id);
  const handoff = record?.build_handoff as { project_id?: string; enrollment_id?: string } | null | undefined;
  if (!record || !handoff?.project_id) return null;
  return { intake, record, projectId: handoff.project_id, enrollmentId: handoff.enrollment_id ?? null };
}

const heldBackOf = (rejected: RejectedItemRecord[]): string[] => (rejected || [])
  .map((r) => String((r?.raw as { value?: unknown } | null)?.value ?? '').trim()).filter(Boolean);

async function sourcesFor(t: PlanTarget): Promise<ClientPlanSources> {
  const i = t.intake;
  const research = i.research
    ? researchText(i.research, (v) => String(v || ''), (v) => (typeof v === 'string' ? v : JSON.stringify(v)))
    : '';
  const line = (label: string, v: unknown) => (v ? `${label}: ${v}` : '');
  return buildClientPlanSources({
    understanding: { title: t.record.title || i.company || 'Client build', proposed_surfaces: t.record.proposed_surfaces || [], items: t.record.items || [] } as ProjectUnderstanding,
    form: [line('The work today', i.process), line('Department', i.department), line('People who do it', i.people_count),
      line('Hours a week', i.hours_per_week), line('Return they need', i.required_return)],
    transcript: i.transcript || '',
    files: await clientFileTexts(i.id, i.client_files || [], i.client_research || ''),
    notes: planNotesOf(i),
    research,
  });
}

export type BeginResult =
  | { ok: true; token: string; target: PlanTarget }
  | { ok: false; status: 404 | 409; reason: 'not_found' | 'no_project' | 'tasks_loaded' | 'running' | 'used_up' };

/** Check and claim. Nothing is generated yet. */
export async function beginClientPlan(intakeId: string, opts: { auto: boolean }): Promise<BeginResult> {
  const intake = await EnterpriseIntake.findByPk(intakeId);
  if (!intake) return { ok: false, status: 404, reason: 'not_found' };
  const target = await clientPlanTarget(intake);
  if (!target) return { ok: false, status: 409, reason: 'no_project' };
  const { clientBuildFacts } = await import('../../sbp/clientBuildGate');
  if ((await clientBuildFacts(target.projectId)).hasStoryTasks) return { ok: false, status: 409, reason: 'tasks_loaded' };
  const token = await claimClientPlan(intakeId, opts);
  if (token) return { ok: true, token, target };
  return { ok: false, status: 409, reason: planRunning(intake) || !opts.auto ? 'running' : 'used_up' };
}

/** Generate and save, holding the claim from beginClientPlan. Never throws: the outcome is on the intake. */
export async function runClientPlan(begun: Extract<BeginResult, { ok: true }>, opts: { auto: boolean }): Promise<'ready' | 'failed' | 'discarded'> {
  const { token, target } = begun;
  const intakeId = target.intake.id;
  const started = Date.now();
  try {
    const sources = await sourcesFor(target);
    const draft = await draftClientPlan(sources, {
      heldBack: heldBackOf(target.record.rejected), enrollmentId: target.enrollmentId,
      openQuestions: (target.record.items || []).filter((x) => x?.classification === 'QUESTION').map((x) => String(x.value)),
    });
    // The slow part is over. If another run took the claim meanwhile, this plan is the old one: drop it.
    if (!(await holdClientPlanClaim(intakeId, token))) return discarded(intakeId);
    const { savePlanDraft } = await import('../../sbp/planStore');
    const saved = await savePlanDraft(target.projectId, draft.plan, { gate: draft.gate, model: draft.model, attempts: draft.attempts });
    const state: ClientPlanState = {
      status: 'ready', at: new Date().toISOString(), version: saved.version, sha: saved.plan_sha256,
      stories: draft.plan.stories.length, requirements: draft.plan.requirements.length, releases: draft.plan.releases.length,
      flags: draft.flags, sources: draft.report,
    };
    if (!(await finishClientPlan(intakeId, token, state))) return discarded(intakeId);
    log('enterprise_client_plan_held', 'success', { intake_id: intakeId, version: saved.version, stories: state.stories, requirements: state.requirements, flags: draft.flags.map((f) => f.code), duration_ms: Date.now() - started });
    await tellAli(target.intake, `Build plan ready to review: ${target.intake.company || target.intake.full_name}`,
      `${state.stories} stories and ${state.requirements} requirements, ${draft.flags.length} thing${draft.flags.length === 1 ? '' : 's'} to check. No tasks load until you approve it on the client page.`, 'insight');
    return 'ready';
  } catch (err) {
    const error_class = (err as { error_class?: string })?.error_class || (err as Error)?.name || 'Error';
    const error = String((err as Error)?.message || err).slice(0, 300);
    log('enterprise_client_plan_failed', 'failure', { intake_id: intakeId, message: error, duration_ms: Date.now() - started }, error_class);
    const before = planStateOf(target.intake) || {};
    const kept = await finishClientPlan(intakeId, token, { ...before, status: 'failed', at: new Date().toISOString(), error_class, error })
      .catch((e) => { log('enterprise_client_plan_state_not_saved', 'failure', { intake_id: intakeId, message: String(e?.message || e).slice(0, 200) }, 'UpstreamUnavailable'); return false; });
    if (kept && opts.auto && (target.intake.client_plan_attempts || 0) + 1 >= MAX_AUTO_ATTEMPTS) {
      await gaveUp(target.intake, error_class);
    }
    return 'failed';
  }
}

function discarded(intakeId: string): 'discarded' {
  log('enterprise_client_plan_discarded', 'partial', { intake_id: intakeId, reason: 'claim_lost' });
  return 'discarded';
}

async function tellAli(intake: EnterpriseIntake, title: string, description: string, type: 'insight' | 'warning'): Promise<void> {
  try {
    const { emitAlert } = await import('../../alertService');
    await emitAlert({ type, severity: 3, urgency: 'medium', sourceType: 'system', impactArea: 'enterprise_clients', entityType: 'enterprise_intake', entityId: intake.id, title, description });
  } catch (err) {
    log('enterprise_client_plan_alert_failed', 'failure', { intake_id: intake.id, message: String((err as Error)?.message || err).slice(0, 200) }, 'UpstreamUnavailable');
  }
}

/** Check, claim, generate, save. */
export async function generateClientPlan(intakeId: string, opts = { auto: true }): Promise<'ready' | 'failed' | 'discarded' | Extract<BeginResult, { ok: false }>['reason']> {
  const begun = await beginClientPlan(intakeId, opts);
  return begun.ok ? runClientPlan(begun, opts) : begun.reason;
}

/** Should the sweep write this client's plan now? PURE; the project's own state is asked after this. */
export function clientPlanDue(i: Pick<EnterpriseIntake, 'understanding_id' | 'interviewed_at' | 'researched_at' | 'research_attempts' | 'lost_at' | 'service' | 'engagement_override' | 'client_plan' | 'client_plan_claimed_at' | 'client_plan_attempts'>, now: Date): boolean {
  if (!i.understanding_id || !i.interviewed_at || i.lost_at || engagementOf(i) !== 'build') return false;
  if (now.getTime() - new Date(i.interviewed_at).getTime() > LOOKBACK_MS) return false;
  if (!i.researched_at && (i.research_attempts || 0) < MAX_RESEARCH_ATTEMPTS) return false;
  if (planRunning(i, now) || (i.client_plan_attempts || 0) >= MAX_AUTO_ATTEMPTS) return false;
  const state = planStateOf(i);
  return !state || (state.status === 'failed' && !state.sha && now.getTime() - new Date(state.at).getTime() >= RETRY_AFTER_MS);
}

/** The process stopped during the last automatic try, so nothing recorded it: say so once instead of going quiet. */
async function reportDiedOnLastTry(i: EnterpriseIntake, now: Date): Promise<void> {
  if (!i.client_plan_claim_token || planRunning(i, now) || (i.client_plan_attempts || 0) < MAX_AUTO_ATTEMPTS || planStateOf(i)?.sha) return;
  const recorded = await finishClientPlan(i.id, i.client_plan_claim_token, { status: 'failed', at: now.toISOString(), error_class: 'RunDied', error: 'The server stopped while the plan was being written.' });
  if (recorded) await gaveUp(i, 'RunDied');
}

const gaveUp = (i: EnterpriseIntake, error_class: string) => tellAli(i, `Build plan could not be written: ${i.company || i.full_name}`,
  `It was tried ${MAX_AUTO_ATTEMPTS} times (${error_class}). Use "Build the plan again" on the client page.`, 'warning');

/** Sweep step: start at most one plan and return at once. The work itself takes minutes and is not awaited. */
export async function syncClientPlans(now = new Date()): Promise<{ started: number; skipped_with_tasks: number }> {
  const out = { started: 0, skipped_with_tasks: 0 };
  const rows = await EnterpriseIntake.findAll({
    where: { understanding_id: { [Op.ne]: null }, interviewed_at: { [Op.gte]: new Date(now.getTime() - LOOKBACK_MS) }, lost_at: null } as Record<string, unknown>,
    order: [['interviewed_at', 'ASC']], limit: 50,
  });
  for (const r of rows) await reportDiedOnLastTry(r, now);
  if (rows.some((r) => planRunning(r, now))) return out; // one at a time, across every client
  const { clientBuildFacts } = await import('../../sbp/clientBuildGate');
  for (const row of rows.filter((r) => clientPlanDue(r, now))) {
    const target = await clientPlanTarget(row);
    if (!target) continue;
    const facts = await clientBuildFacts(target.projectId);
    if (facts.hasStoryTasks) { out.skipped_with_tasks++; continue; }
    if (!facts.publishedSha) continue; // their demo plan is not up yet
    const begun = await beginClientPlan(row.id, { auto: true });
    if (!begun.ok) continue;
    void runClientPlan(begun, { auto: true });
    out.started = 1;
    return out;
  }
  return out;
}
