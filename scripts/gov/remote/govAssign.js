// govAssign.js - runs INSIDE the prod backend container and assigns a vetted gov bid to an intern.
//   ssh <host> docker exec -i accelerator-backend node -   < (govAssignCore.js + input line + this file)
// The caller prepends govAssignCore.js and ONE line: `globalThis.__GA = {"mode":..,"key":..,"assignee":..,"actor":..,"go":..};`
// Inputs travel inside the script body, never on a command line, so nothing reaches a shell. This script
// re-validates them anyway (it never trusts the caller).
//
// It calls the SAME deployed services the admin Gov Qualification routes call (/app/dist), in the same order a
// person clicks through the admin page: establish -> approve -> delivery project -> build spec -> create the
// intern's monitored project (dated tasks, back-planned to the day before the deadline) -> authorize build.
// Modes: `interns` and `bids` (read the two picker lists) and `assign` (dry run unless go=1).
// Output: JSON log lines on stderr (with a correlation id); exactly ONE `GOVJSON {...}` line on stdout.
//
// Failure-first notes:
//   - What if it fails mid-way? Every step is idempotent and re-derived from the database on the next run
//     (decisions are versioned forks; the delivery project and student project are reused when they exist), so
//     a re-run resumes where it stopped. No step is retried in-process: the caller re-runs (cap: 3, see the plan).
//   - Timeouts: build spec 120 s, materialize 360 s, every other step 60 s.
//   - Errors are classified: ValidationError, NotFound, Conflict, Blocked, UpstreamUnavailable, Timeout, Internal.
//   - Handled: bad input, unknown bid, no attested ZIP, no requirements, already assigned to someone else, AI
//     spec/plan unavailable, version conflict. Not handled: a DB outage mid-transaction (the services' own
//     transactions apply; re-run after recovery).
// Session CC-20261202-goul.
'use strict';
const crypto = require('crypto');
const Core = globalThis.GovAssignCore || require('../govAssignCore');
const CID = crypto.randomUUID();
const T0 = Date.now();

function log(level, event, context) {
  process.stderr.write(JSON.stringify({ timestamp: new Date().toISOString(), level, service: 'gov-assign', event, correlation_id: CID, duration_ms: Date.now() - T0, context: context || {} }) + '\n');
}
class StepError extends Error { constructor(cls, msg) { super(msg); this.errorClass = cls; } }
function withTimeout(p, ms, what) {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new StepError('Timeout', what + ' timed out after ' + ms / 1000 + 's')), ms); })])
    .finally(() => clearTimeout(t));
}
function done(out) {
  process.stdout.write('GOVJSON ' + JSON.stringify(Object.assign({ correlationId: CID }, out)) + '\n', () => process.exit(out.error ? 1 : 0));
}
function classify(err) {
  if (err && err.errorClass) return err.errorClass;
  const n = String((err && err.name) || (err && err.constructor && err.constructor.name) || '');
  if (/Conflict|ChangedSource/.test(n)) return 'Conflict';
  if (/NotFound/.test(n)) return 'NotFound';
  if (/Blocked|EvidenceInsufficient|SelfApproval/.test(n)) return 'Blocked';
  if (n === 'GovMaterializeError') return err.reason === 'decompose_error' ? 'UpstreamUnavailable' : 'Blocked';
  return 'Internal';
}

const D = '/app/dist';
const ENTITY = 'colaberry';

async function q(sequelize, sql, replacements) {
  const [rows] = await withTimeout(sequelize.query(sql, { replacements }), 60000, 'database read');
  return rows;
}

/** Everything the planner needs, read fresh from the database. */
async function readState(sequelize, key, assignee) {
  const qual = (await q(sequelize, `SELECT id, version, decision, delivery_project_id, requirements_json, source_snapshot
    FROM gov_qualifications WHERE canonical_opportunity_id = :key AND bidding_entity = :be AND status = 'active'
    ORDER BY version DESC LIMIT 1`, { key, be: ENTITY }))[0] || null;
  const job = (await q(sequelize, `SELECT result_json FROM gov_extraction_jobs WHERE qualification_key = :key AND status = 'completed'
    ORDER BY created_at DESC LIMIT 1`, { key }))[0] || null;
  const vet = (await q(sequelize, `SELECT opportunity_json FROM gov_ai_vettings WHERE qualification_key = :key ORDER BY last_uploaded_at DESC NULLS LAST LIMIT 1`, { key }))[0] || null;
  let materialized = null;
  if (qual && qual.delivery_project_id) {
    const m = (await q(sequelize, `SELECT p.id AS project_id, e.email, e.full_name FROM contract_tracks t
      JOIN projects p ON p.id = t.solution_student_project_id JOIN enrollments e ON e.id = p.enrollment_id
      WHERE t.delivery_project_id = :dp AND t.track_type = 'solution_build' LIMIT 1`, { dp: qual.delivery_project_id }))[0];
    if (m) {
      const idRow = (await q(sequelize, `SELECT id FROM platform_identities WHERE primary_email = lower(:e) LIMIT 1`, { e: m.email }))[0];
      materialized = { projectId: m.project_id, assigneeIdentityId: idRow ? String(idRow.id) : null, assigneeName: m.full_name, assigneeEmail: m.email };
    }
  }
  let authorized;
  if (qual && qual.delivery_project_id) {
    authorized = (await q(sequelize, `SELECT 1 FROM build_authorizations WHERE delivery_project_id = :dp AND scope = 'solution_build' AND revoked_at IS NULL LIMIT 1`, { dp: qual.delivery_project_id })).length > 0;
  }
  const rj = (qual && qual.requirements_json) || {};
  const docs = Array.isArray(rj.reviewedDocuments) ? rj.reviewedDocuments : [];
  const result = (job && job.result_json) || {};
  return {
    qual, vetting: vet ? vet.opportunity_json : null, candidates: result.candidates || [], items: result.items || [],
    plannerState: {
      qualification: qual ? { version: qual.version, decision: qual.decision, deliveryProjectId: qual.delivery_project_id,
        attested: docs.some((d) => d && d.method === 'solicitation_zip' && d.sha256), establishedCount: (rj.established || []).length } : null,
      candidateCount: (result.candidates || []).length, materialized, assignee, authorized,
    },
  };
}

async function internsMode(sequelize) {
  const { listActiveInternsForAssignment } = require(D + '/services/factory/govBuildAssignment');
  const interns = await withTimeout(listActiveInternsForAssignment(), 60000, 'intern list');
  const gov = await q(sequelize, `SELECT DISTINCT lower(e.email) AS email FROM projects p JOIN enrollments e ON e.id = p.enrollment_id
    WHERE p.project_variables->>'kind' = 'gov' AND p.archived_at IS NULL`, {});
  return { mode: 'interns', interns: Core.rankInterns(interns, gov.map((r) => r.email)) };
}

async function bidsMode(sequelize) {
  const { resolveGovCloseDateWithVetting } = require(D + '/services/factory/govPipeline');
  const rows = await q(sequelize, `SELECT DISTINCT ON (g.canonical_opportunity_id) g.canonical_opportunity_id AS key, g.requirements_json, g.source_snapshot,
      g.delivery_project_id, g.decision,
      (SELECT coalesce(jsonb_array_length(j.result_json->'candidates'),0) FROM gov_extraction_jobs j WHERE j.qualification_key = g.canonical_opportunity_id AND j.status = 'completed' ORDER BY j.created_at DESC LIMIT 1) AS candidate_count,
      (SELECT v.opportunity_json FROM gov_ai_vettings v WHERE v.qualification_key = g.canonical_opportunity_id ORDER BY v.last_uploaded_at DESC NULLS LAST LIMIT 1) AS vetting,
      (SELECT e.full_name FROM contract_tracks t JOIN projects p ON p.id = t.solution_student_project_id JOIN enrollments e ON e.id = p.enrollment_id
        WHERE t.delivery_project_id = g.delivery_project_id AND t.track_type = 'solution_build' LIMIT 1) AS assigned_to
    FROM gov_qualifications g WHERE g.bidding_entity = :be AND g.status = 'active' AND g.canonical_opportunity_id LIKE 'gws:%'
    ORDER BY g.canonical_opportunity_id, g.version DESC`, { be: ENTITY });
  const shaped = rows.map((r) => {
    const rj = r.requirements_json || {};
    const docs = Array.isArray(rj.reviewedDocuments) ? rj.reviewedDocuments : [];
    const prov = rj.provenance || {};
    return { key: r.key, title: prov.title || (r.vetting && r.vetting.title) || null, agency: prov.agency || (r.vetting && r.vetting.agency) || null,
      deadline: resolveGovCloseDateWithVetting(r, r.vetting), attested: docs.some((d) => d && d.method === 'solicitation_zip' && d.sha256),
      candidateCount: Number(r.candidate_count || 0), assignedTo: r.assigned_to || null };
  });
  return { mode: 'bids', bids: Core.assignableBids(shaped, new Date().toISOString()) };
}

/** Best effort, like the admin page's one-click create: a refusal is logged, never fatal.
 *  Idempotent: skips the insert when an active solution_build authorization already exists, so a GO
 *  re-run (or a double click) never stacks duplicate build_authorizations (T3 finding). */
async function authorize(sequelize, dp, qualificationId, actor, key) {
  try {
    const existing = await q(sequelize, `SELECT 1 FROM build_authorizations WHERE delivery_project_id = :dp AND scope = 'solution_build' AND revoked_at IS NULL LIMIT 1`, { dp });
    if (existing.length) { log('info', 'gov_assign_authorize_noop', { key }); return; }
    const { authorizeBuild } = require(D + '/services/factory/buildAuthorization');
    await withTimeout(authorizeBuild({ deliveryProjectId: dp, govQualificationId: qualificationId, approverIdentityId: actor, scope: 'solution_build', resourceLimit: 'standard', rationale: 'Intern case-study build (gov-assign).' }), 60000, 'authorize build');
    log('info', 'gov_assign_authorized', { key });
  } catch (e) { log('warn', 'gov_assign_authorize_skipped', { key, error_class: classify(e), message: String(e.message).slice(0, 200) }); }
}

async function assignMode(sequelize, v) {
  const svc = require(D + '/services/factory/govQualification');
  const st = await readState(sequelize, v.key, v.assignee);
  const plan = Core.planSteps(st.plannerState);
  const rj = (st.qual && st.qual.requirements_json) || {};
  const prov = rj.provenance || {};
  const title = (prov.title || (st.vetting && st.vetting.title) || null);
  const buyer = (prov.agency || (st.vetting && st.vetting.agency) || null);
  const { resolveGovCloseDateWithVetting } = require(D + '/services/factory/govPipeline');
  const deadline = Core.pickDeadline([st.qual ? resolveGovCloseDateWithVetting(st.qual, st.vetting) : null]);
  const ident = (await q(sequelize, `SELECT id, primary_email, display_name FROM platform_identities WHERE id = :id LIMIT 1`, { id: v.assignee }))[0];
  if (!ident) throw new StepError('NotFound', 'The selected intern has no platform identity.');
  const base = { mode: 'assign', key: v.key, title, deadline, assigneeName: ident.display_name || ident.primary_email, assigneeEmail: ident.primary_email, go: v.go, steps: plan.steps };
  log('info', 'gov_assign_planned', { key: v.key, steps: plan.steps, blocked: plan.blocked && plan.blocked.reason, deadline });
  if (plan.blocked) return Object.assign(base, { blocked: plan.blocked, assigneeName: plan.blocked.reason === 'already_assigned' ? st.plannerState.materialized.assigneeName : base.assigneeName });
  if (!v.go) return base;

  // Already fully assigned to this intern (planSteps returned no steps): a GO re-run must change
  // nothing. Returning base here (no `project`) is what resultText renders as "Already assigned ...
  // Nothing changed", and skipping the spec/materialize/authorize block below is what prevents a
  // duplicate build_authorization on every re-run (the T3 idempotency break).
  if (plan.steps.length === 0) return base;

  if (plan.steps.length === 1 && plan.steps[0] === 'authorize_build') {
    await authorize(sequelize, st.qual.delivery_project_id, st.qual.id, v.actor, v.key);
    return Object.assign(base, { authorizedOnly: true });
  }
  let current = st.qual;
  if (plan.steps.includes('establish')) {
    const established = Core.mapCandidatesToEstablished(st.candidates, st.items, rj.established || []);
    current = await withTimeout(svc.recordDecision({
      canonicalOpportunityId: v.key, biddingEntity: ENTITY, expectedVersion: current.version, decision: 'needs_evidence',
      rationale: 'Case-study build: requirements established for intern assignment (gov-assign, ' + CID + ').',
      reviewerIdentityId: v.actor, effortCap: null, reassessmentConditions: null, establishedRequirements: established,
    }), 60000, 'establish');
    log('info', 'gov_assign_established', { key: v.key, count: established.length, version: current.version });
  }
  if (plan.steps.includes('approve')) {
    current = await withTimeout(svc.approveDecoupledQualification({
      gwsKey: v.key, biddingEntity: ENTITY, expectedVersion: current.version, decision: 'approved_bid_pursuit',
      approverIdentityId: v.actor, rationale: 'Approved for an intern case-study build (gov-assign, ' + CID + ').', masterAdminOverride: true,
    }), 60000, 'approve');
    log('info', 'gov_assign_approved', { key: v.key, version: current.version });
  }
  if (plan.steps.includes('ensure_delivery_project')) {
    const { ensureGovTwoTrackProject } = require(D + '/services/factory/govDeliveryProject');
    const crj = current.requirements_json || {};
    await withTimeout(ensureGovTwoTrackProject({ qualificationId: current.id, canonicalOpportunityId: v.key, established: crj.established || [],
      provenance: crj.provenance || null, approverIdentityId: v.actor, pursuitKind: crj.pursuitKind === 'services' ? 'services' : 'software' }), 60000, 'delivery project');
  }
  const fresh = (await readState(sequelize, v.key, v.assignee)).qual;
  const dp = fresh && fresh.delivery_project_id;
  if (!dp) throw new StepError('Blocked', 'The pursuit is approved but has no delivery project yet. Re-run to retry.');
  const reqs = ((fresh.requirements_json || {}).established || []).map((r) => ({ id: String(r.id).slice(0, 60), text: String(r.text).slice(0, 4000) }));

  const { generateBuildSpec } = require(D + '/services/factory/govBuildSpec');
  const daysLeft = deadline ? Math.ceil((Date.parse(deadline) - Date.now()) / 86400000) : null;
  const spec = await withTimeout(generateBuildSpec({ requirements: reqs, title, buyer, daysLeft }), 120000, 'build spec');
  if (spec.error) log('warn', 'gov_assign_spec_unavailable', { key: v.key, error: spec.error }); // advisory: materialize still runs
  const actor = (await q(sequelize, `SELECT id FROM platform_identities WHERE primary_email = :e LIMIT 1`, { e: v.actor }))[0];
  const { materializeGovBuildProject } = require(D + '/services/factory/govProjectMaterialization');
  const mat = await withTimeout(materializeGovBuildProject({ deliveryProjectId: dp, canonicalOpportunityId: v.key, assigneeIdentityId: v.assignee,
    requirements: reqs, title, buyer, buildSpec: spec.error ? null : spec.spec, deadline, projectName: title ? String(title).slice(0, 200) : null,
    actorIdentityId: actor ? String(actor.id) : null }), 360000, 'materialize');
  log('info', 'gov_assign_materialized', { key: v.key, projectId: mat.projectId, created: mat.created, tasks: mat.tasks });
  await authorize(sequelize, dp, fresh.id, v.actor, v.key);
  const ver = (await q(sequelize, `SELECT count(*)::int AS tasks, max(due_on)::text AS last_due FROM student_tasks WHERE project_id = :p`, { p: mat.projectId }))[0];
  return Object.assign(base, { project: { id: mat.projectId, created: mat.created, tasks: ver.tasks, lists: mat.lists }, lastDue: ver.last_due, deliveryProjectId: dp, specUsed: !spec.error });
}

(async () => {
  const v = Core.validateInputs(globalThis.__GA || {});
  if (!v.ok) { log('warn', 'gov_assign_invalid_input', { errors: v.errors }); return done({ error: 'Invalid input: ' + v.errors.join('; '), errorClass: 'ValidationError' }); }
  require(D + '/models'); // registers models + associations the services rely on
  const { sequelize } = require(D + '/config/database');
  const out = v.value.mode === 'interns' ? await internsMode(sequelize)
    : v.value.mode === 'bids' ? await bidsMode(sequelize) : await assignMode(sequelize, v.value);
  out.text = Core.resultText(out);
  log('info', 'gov_assign_done', { outcome: out.blocked ? 'partial' : 'success' });
  done(out);
})().catch((err) => {
  const cls = classify(err);
  log('error', 'gov_assign_failed', { error_class: cls, message: String(err && err.message).slice(0, 300) });
  done({ error: String((err && err.message) || 'failed').slice(0, 300), errorClass: cls });
});
