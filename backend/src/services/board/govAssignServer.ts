/**
 * govAssignServer (GV1.4, Gov Contracts process Release 1): the gov-bid assignment, run by the backend itself.
 *
 * Until now SYNAPSE's Assign button piped scripts/gov/remote/govAssign.js into the production container over the caller's
 * ssh key, so only a machine holding that key could assign (Ali; never Kes or anyone else). This is the same program as a
 * service: the same reads, the same planner (govAssignCore.planSteps), the same services in the same order, the same
 * idempotency (a re-run plans zero steps; the build authorization is inserted only when none is active). The board routes
 * call it behind the gov-decider guard.
 *
 * Failure: every step has a timeout (60 s reads/writes, 120 s spec, 360 s materialize). A step that throws stops the run;
 * the error is classified (Conflict, NotFound, Blocked, UpstreamUnavailable, Timeout, Internal) and returned, and a re-run
 * resumes from what is already done (planSteps reads fresh state). The spec is advisory: if it fails, materialize still
 * runs without it, exactly as before. Not handled: a well-formed but wrong extraction (a person reviews the plan).
 *
 * `any` here: raw query rows and stored JSON (requirements_json, result_json, opportunity_json) with no typed shape; the
 * service inputs are typed through Parameters<> at each call.
 */
import { QueryTypes } from 'sequelize';
import * as Core from './govAssignCore';

const ENTITY = 'colaberry';

export class AssignStepError extends Error {
  constructor(public errorClass: string, message: string) { super(message); this.name = 'AssignStepError'; }
}

function log(level: 'info' | 'warn' | 'error', event: string, context: Record<string, unknown>): void {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-assign', event, context }));
}

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new AssignStepError('Timeout', `${what} timed out after ${ms / 1000}s`)), ms); })])
    .finally(() => clearTimeout(t));
}

export function classify(err: unknown): string {
  const e = err as { errorClass?: string; name?: string; reason?: string; constructor?: { name?: string } } | null;
  if (e?.errorClass) return e.errorClass;
  const n = String(e?.name || e?.constructor?.name || '');
  if (/Conflict|ChangedSource/.test(n)) return 'Conflict';
  if (/NotFound/.test(n)) return 'NotFound';
  if (/Blocked|EvidenceInsufficient|SelfApproval/.test(n)) return 'Blocked';
  if (n === 'GovMaterializeError') return e?.reason === 'decompose_error' ? 'UpstreamUnavailable' : 'Blocked';
  return 'Internal';
}

async function q(sql: string, replacements: Record<string, unknown>): Promise<any[]> {
  const { sequelize } = await import('../../config/database');
  return withTimeout(sequelize.query(sql, { replacements, type: QueryTypes.SELECT }) as Promise<any[]>, 60_000, 'database read');
}

async function readState(key: string, assignee: string | null) {
  const qual = (await q(`SELECT id, version, decision, delivery_project_id, requirements_json, source_snapshot
    FROM gov_qualifications WHERE canonical_opportunity_id = :key AND bidding_entity = :be AND status = 'active'
    ORDER BY version DESC LIMIT 1`, { key, be: ENTITY }))[0] || null;
  const job = (await q(`SELECT result_json FROM gov_extraction_jobs WHERE qualification_key = :key AND status = 'completed'
    ORDER BY created_at DESC LIMIT 1`, { key }))[0] || null;
  const vet = (await q(`SELECT opportunity_json FROM gov_ai_vettings WHERE qualification_key = :key ORDER BY last_uploaded_at DESC NULLS LAST LIMIT 1`, { key }))[0] || null;
  let materialized: Core.PlannerState['materialized'] & { assigneeEmail?: string } | null = null;
  if (qual?.delivery_project_id) {
    const m = (await q(`SELECT p.id AS project_id, e.email, e.full_name FROM contract_tracks t
      JOIN projects p ON p.id = t.solution_student_project_id JOIN enrollments e ON e.id = p.enrollment_id
      WHERE t.delivery_project_id = :dp AND t.track_type = 'solution_build' LIMIT 1`, { dp: qual.delivery_project_id }))[0];
    if (m) {
      const idRow = (await q(`SELECT id FROM platform_identities WHERE primary_email = lower(:e) LIMIT 1`, { e: m.email }))[0];
      materialized = { projectId: String(m.project_id), assigneeIdentityId: idRow ? String(idRow.id) : null, assigneeName: m.full_name, assigneeEmail: m.email };
    }
  }
  let authorized: boolean | undefined;
  if (qual?.delivery_project_id) {
    authorized = (await q(`SELECT 1 FROM build_authorizations WHERE delivery_project_id = :dp AND scope = 'solution_build' AND revoked_at IS NULL LIMIT 1`,
      { dp: qual.delivery_project_id })).length > 0;
  }
  const rj = qual?.requirements_json || {};
  const docs: any[] = Array.isArray(rj.reviewedDocuments) ? rj.reviewedDocuments : [];
  const result = job?.result_json || {};
  const plannerState: Core.PlannerState = {
    qualification: qual ? { version: qual.version, decision: qual.decision, deliveryProjectId: qual.delivery_project_id,
      attested: docs.some((d) => d && d.method === 'solicitation_zip' && d.sha256), establishedCount: (rj.established || []).length } : null,
    candidateCount: (result.candidates || []).length, materialized, assignee, authorized,
  };
  return { qual, vetting: vet ? vet.opportunity_json : null, candidates: result.candidates || [], items: result.items || [], plannerState };
}

export async function listInterns(): Promise<Core.InternOut[]> {
  const { listActiveInternsForAssignment } = await import('../factory/govBuildAssignment');
  const interns = await withTimeout(listActiveInternsForAssignment(), 60_000, 'intern list');
  const gov = await q(`SELECT DISTINCT lower(e.email) AS email FROM projects p JOIN enrollments e ON e.id = p.enrollment_id
    WHERE p.project_variables->>'kind' = 'gov' AND p.archived_at IS NULL`, {});
  return Core.rankInterns(interns as unknown as Core.InternIn[], gov.map((r) => String(r.email)));
}

export async function listAssignableBids(todayIso: string): Promise<Core.BidOut[]> {
  const { resolveGovCloseDateWithVetting } = await import('../factory/govPipeline');
  const rows = await q(`SELECT DISTINCT ON (g.canonical_opportunity_id) g.canonical_opportunity_id AS key, g.requirements_json, g.source_snapshot,
      g.delivery_project_id, g.decision,
      (SELECT coalesce(jsonb_array_length(j.result_json->'candidates'),0) FROM gov_extraction_jobs j WHERE j.qualification_key = g.canonical_opportunity_id AND j.status = 'completed' ORDER BY j.created_at DESC LIMIT 1) AS candidate_count,
      (SELECT v.opportunity_json FROM gov_ai_vettings v WHERE v.qualification_key = g.canonical_opportunity_id ORDER BY v.last_uploaded_at DESC NULLS LAST LIMIT 1) AS vetting,
      (SELECT e.full_name FROM contract_tracks t JOIN projects p ON p.id = t.solution_student_project_id JOIN enrollments e ON e.id = p.enrollment_id
        WHERE t.delivery_project_id = g.delivery_project_id AND t.track_type = 'solution_build' LIMIT 1) AS assigned_to
    FROM gov_qualifications g WHERE g.bidding_entity = :be AND g.status = 'active' AND g.canonical_opportunity_id LIKE 'gws:%'
    ORDER BY g.canonical_opportunity_id, g.version DESC`, { be: ENTITY });
  return Core.assignableBids(rows.map((r) => {
    const rj = r.requirements_json || {};
    const docs: any[] = Array.isArray(rj.reviewedDocuments) ? rj.reviewedDocuments : [];
    const prov = rj.provenance || {};
    return { key: r.key, title: prov.title || r.vetting?.title || null, agency: prov.agency || r.vetting?.agency || null,
      deadline: resolveGovCloseDateWithVetting(r, r.vetting), attested: docs.some((d) => d && d.method === 'solicitation_zip' && d.sha256),
      candidateCount: Number(r.candidate_count || 0), assignedTo: r.assigned_to || null };
  }), todayIso);
}

/** Insert the solution_build authorization only when none is active. A refusal is logged, never fatal. */
async function authorize(dp: string, qualificationId: string, actor: string, key: string): Promise<void> {
  try {
    const existing = await q(`SELECT 1 FROM build_authorizations WHERE delivery_project_id = :dp AND scope = 'solution_build' AND revoked_at IS NULL LIMIT 1`, { dp });
    if (existing.length) { log('info', 'gov_assign_authorize_noop', { key }); return; }
    const { authorizeBuild } = await import('../factory/buildAuthorization');
    await withTimeout(authorizeBuild({ deliveryProjectId: dp, govQualificationId: qualificationId, approverIdentityId: actor, scope: 'solution_build',
      resourceLimit: 'standard', rationale: 'Intern case-study build (gov-assign).' } as Parameters<typeof authorizeBuild>[0]), 60_000, 'authorize build');
    log('info', 'gov_assign_authorized', { key });
  } catch (e) { log('warn', 'gov_assign_authorize_skipped', { key, error_class: classify(e), message: String((e as Error)?.message).slice(0, 200) }); }
}

export interface AssignInput { key: string; assignee: string; actor: string; runId: string }
export interface AssignOutput {
  key: string; title: string | null; deadline: string | null; assigneeName: string; assigneeEmail: string; steps: Core.AssignStep[];
  blocked?: Core.Blocked; authorizedOnly?: boolean; deliveryProjectId?: string | null;
  project?: { id: string; created: boolean; tasks: number }; lastDue?: string | null; specUsed?: boolean; text: string;
}

/** Run the assignment for real (the board has no dry run: the planner itself makes a re-run change nothing). */
export async function runAssign(v: AssignInput): Promise<AssignOutput> {
  const valid = Core.validateInputs({ mode: 'assign', key: v.key, assignee: v.assignee, actor: v.actor, go: '1' });
  if (!valid.ok) throw new AssignStepError('ValidationError', valid.errors.join('; '));
  const assignee = String(valid.value.assignee);
  const svc = await import('../factory/govQualification');
  const { resolveGovCloseDateWithVetting } = await import('../factory/govPipeline');
  const st = await readState(v.key, assignee);
  const plan = Core.planSteps(st.plannerState);
  const rj = st.qual?.requirements_json || {};
  const prov = rj.provenance || {};
  const title: string | null = prov.title || st.vetting?.title || null;
  const buyer: string | null = prov.agency || st.vetting?.agency || null;
  const deadline = Core.pickDeadline([st.qual ? resolveGovCloseDateWithVetting(st.qual, st.vetting) : null]);
  const ident = (await q(`SELECT id, primary_email, display_name FROM platform_identities WHERE id = :id LIMIT 1`, { id: assignee }))[0];
  if (!ident) throw new AssignStepError('NotFound', 'The selected intern has no platform identity.');
  const base: AssignOutput = { key: v.key, title, deadline, assigneeName: ident.display_name || ident.primary_email, assigneeEmail: ident.primary_email,
    steps: plan.steps, deliveryProjectId: st.qual?.delivery_project_id ?? null, text: '' };
  const finish = (o: AssignOutput): AssignOutput => ({ ...o, text: Core.resultText({ ...o, go: true }) });
  log('info', 'gov_assign_planned', { key: v.key, run_id: v.runId, steps: plan.steps, blocked: plan.blocked?.reason, deadline });
  if (plan.blocked) {
    return finish({ ...base, blocked: plan.blocked,
      assigneeName: plan.blocked.reason === 'already_assigned' ? String(st.plannerState.materialized?.assigneeName || base.assigneeName) : base.assigneeName });
  }
  if (plan.steps.length === 0) return finish(base); // already fully assigned to this intern: change nothing
  if (plan.steps.length === 1 && plan.steps[0] === 'authorize_build') {
    await authorize(st.qual.delivery_project_id, st.qual.id, v.actor, v.key);
    return finish({ ...base, authorizedOnly: true });
  }
  let current = st.qual;
  if (plan.steps.includes('establish')) {
    const established = Core.mapCandidatesToEstablished(st.candidates, st.items, rj.established || []);
    current = await withTimeout(svc.recordDecision({
      canonicalOpportunityId: v.key, biddingEntity: ENTITY, expectedVersion: current.version, decision: 'needs_evidence',
      rationale: `Case-study build: requirements established for intern assignment (gov-assign, ${v.runId}).`,
      reviewerIdentityId: v.actor, effortCap: null, reassessmentConditions: null, establishedRequirements: established,
    } as Parameters<typeof svc.recordDecision>[0]), 60_000, 'establish');
    log('info', 'gov_assign_established', { key: v.key, count: established.length, version: current.version });
  }
  if (plan.steps.includes('approve')) {
    current = await withTimeout(svc.approveDecoupledQualification({
      gwsKey: v.key, biddingEntity: ENTITY, expectedVersion: current.version, decision: 'approved_bid_pursuit',
      approverIdentityId: v.actor, rationale: `Approved for an intern case-study build (gov-assign, ${v.runId}).`, masterAdminOverride: true,
    } as Parameters<typeof svc.approveDecoupledQualification>[0]), 60_000, 'approve');
    log('info', 'gov_assign_approved', { key: v.key, version: current.version });
  }
  if (plan.steps.includes('ensure_delivery_project')) {
    const { ensureGovTwoTrackProject } = await import('../factory/govDeliveryProject');
    const crj = current.requirements_json || {};
    await withTimeout(ensureGovTwoTrackProject({ qualificationId: current.id, canonicalOpportunityId: v.key, established: crj.established || [],
      provenance: crj.provenance || null, approverIdentityId: v.actor, pursuitKind: crj.pursuitKind === 'services' ? 'services' : 'software',
    } as Parameters<typeof ensureGovTwoTrackProject>[0]), 60_000, 'delivery project');
  }
  const fresh = (await readState(v.key, assignee)).qual;
  const dp: string | null = fresh?.delivery_project_id ?? null;
  if (!dp) throw new AssignStepError('Blocked', 'The pursuit is approved but has no delivery project yet. Re-run to retry.');
  const reqs = ((fresh.requirements_json || {}).established || []).map((r: any) => ({ id: String(r.id).slice(0, 60), text: String(r.text).slice(0, 4000) }));

  const { generateBuildSpec } = await import('../factory/govBuildSpec');
  const daysLeft = deadline ? Math.ceil((Date.parse(deadline) - Date.now()) / 86_400_000) : null;
  const spec = await withTimeout(generateBuildSpec({ requirements: reqs, title, buyer, daysLeft } as Parameters<typeof generateBuildSpec>[0]), 120_000, 'build spec');
  if (spec.error) log('warn', 'gov_assign_spec_unavailable', { key: v.key, error: spec.error });
  const actor = (await q(`SELECT id FROM platform_identities WHERE primary_email = :e LIMIT 1`, { e: v.actor }))[0];
  const { materializeGovBuildProject } = await import('../factory/govProjectMaterialization');
  const mat = await withTimeout(materializeGovBuildProject({ deliveryProjectId: dp, canonicalOpportunityId: v.key, assigneeIdentityId: assignee,
    requirements: reqs, title, buyer, buildSpec: spec.error ? null : spec.spec, deadline, projectName: title ? String(title).slice(0, 200) : null,
    actorIdentityId: actor ? String(actor.id) : null } as Parameters<typeof materializeGovBuildProject>[0]), 360_000, 'materialize');
  log('info', 'gov_assign_materialized', { key: v.key, projectId: mat.projectId, created: mat.created });
  await authorize(dp, fresh.id, v.actor, v.key);
  const ver = (await q(`SELECT count(*)::int AS tasks, max(due_on)::text AS last_due FROM student_tasks WHERE project_id = :p`, { p: mat.projectId }))[0];
  return finish({ ...base, deliveryProjectId: dp, project: { id: String(mat.projectId), created: !!mat.created, tasks: Number(ver?.tasks || 0) },
    lastDue: ver?.last_due ?? null, specUsed: !spec.error });
}
