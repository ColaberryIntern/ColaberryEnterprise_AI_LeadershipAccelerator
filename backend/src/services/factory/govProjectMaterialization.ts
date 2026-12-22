/**
 * govProjectMaterialization — turn an authorized gov build into a REAL monitored student project.
 *
 * This is the P2.3 write path behind Ali's "approve a build + assign to an intern → their project profile →
 * monitor like the Command Center". It is an EXPLICIT, section-gated admin action — never automatic. It:
 *   1. resolves the assigned builder's identity → their Enrollment (link graph, else email) → cohort → program;
 *   2. obtains the SAME raw BuildPlan the Build-step Gantt showed (reusing the cached decomposition) and GATES it;
 *   3. idempotently creates/reuses ONE student project for the pursuit's solution_build track (anchored on
 *      ContractTrack.solution_student_project_id via the existing linkGovBuildToStudentProject), marking its
 *      origin in project_variables, naming it (a project with no name is invisible on the delivery board);
 *   4. materializes the plan's releases/stories as student_task_lists / student_tasks on a synthetic
 *      [today → deadline] schedule (idempotent on (project_id, story_id), injects the STORY-000 Command Center).
 *
 * Idempotent + additive (no migration): re-running reuses the same project and upserts tasks — no duplicates,
 * no un-completing. Errors are TYPED and surfaced (this is a write, not fail-soft-silent). Reuses the SBP engine
 * + projectService + linkGovBuildToStudentProject UNCHANGED.
 */
import { Op } from 'sequelize';
import { getIdentityLinks } from '../../modules/identity/platformIdentityService';
import PlatformIdentity from '../../models/PlatformIdentity';
import Enrollment from '../../models/Enrollment';
import ContractTrack from '../../models/ContractTrack';
import { createDetachedProjectForEnrollment } from '../projectService';
import Project from '../../models/Project';
import { materializePlanAsTasks } from '../sbp/materializeTasks';
import { buildSchedule, type CohortWindow, type Schedule } from '../sbp/buildSchedule';
import { gatePlan, blockingViolations } from '../sbp/planGate';
import { savePlanDraft, publishPlan, getPublishedPlan } from '../sbp/planStore';
import type { BuildPlan } from '../sbp/planContract';
import { linkGovBuildToStudentProject } from './govDeliveryProject';
import { ensureAssigneeCanBuild } from './govBuildAssignment';
import { factoryId } from './factoryIds';
import { decomposeGovBuildPlanRaw } from './govBuildPlanAI';
import { rescaleScheduleToDeadline } from './govScheduleWindow';
import { reanalyzeProposalBlueprint } from './proposal/reanalyzeProposalBlueprint';
import { normalizeGovReleaseLadder, withDefaultGovParking } from './govReleaseLadder';

export type GovMaterializeReason =
  | 'no_enrollment' | 'no_program' | 'decompose_error' | 'plan_blocked' | 'bad_input'
  /** The intern's builder role could not be granted on the delivery project — see the grant step below. */
  | 'grant_failed';
export class GovMaterializeError extends Error {
  constructor(public readonly reason: GovMaterializeReason, message: string) {
    super(message);
    this.name = 'GovMaterializeError';
  }
}

export interface MaterializeGovProjectInput {
  deliveryProjectId: string;
  canonicalOpportunityId: string;
  assigneeIdentityId: string;
  requirements: { id: string; text: string }[];
  title?: string | null;
  buyer?: string | null;
  buildSpec?: string | null;
  deadline?: string | null;
  projectName?: string | null;
  actorIdentityId?: string | null;
  now?: Date;
}
export interface MaterializeGovProjectResult {
  projectId: string;
  created: boolean;
  enrollmentId: string;
  lists: number;
  tasks: number;
  releaseCount: number;
  storyCount: number;
}

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Schedule the build, then — when a submission `deadline` is known — back-schedule it to FINISH THE DAY
 * BEFORE IT (the owner's rule: "day before the deadline; it's already last minute"), so the materialized
 * tasks match the dated plan the operator approved instead of spreading over natural weeks into 2027. With
 * no deadline it keeps the plan's natural forward weeks. PURE.
 */
export function govSyntheticSchedule(plan: BuildPlan, now: Date, deadline?: Date | null): Schedule {
  const now0 = startOfUtcDay(now);
  const maxWeek = Math.max(1, ...plan.releases.map((r) => r.week_end || r.week_start || 1));
  const window: CohortWindow = { cohortStart: now0, asOf: now0, startWeek: 1, prepWeek: maxWeek + 1, demoWeek: maxWeek + 2 };
  const releases = plan.releases.map((r) => ({ key: r.key, name: r.name, week_start: r.week_start, week_end: r.week_end }));
  const storiesByRelease = new Map<string, string[]>();
  for (const s of plan.stories) {
    const arr = storiesByRelease.get(s.release) ?? [];
    arr.push(s.id);
    storiesByRelease.set(s.release, arr);
  }
  return rescaleScheduleToDeadline(buildSchedule({ window, releases, storiesByRelease }), now0, deadline ?? null);
}

/** Resolve a builder's PlatformIdentity to an Enrollment id: the link graph first, then a case-insensitive email match. */
export async function resolveEnrollmentForIdentity(identityId: string): Promise<string> {
  try {
    const links = await getIdentityLinks(identityId);
    if (links.enrollment && links.enrollment[0]) return links.enrollment[0];
  } catch { /* link graph may be unavailable — fall through to email */ }
  const identity = await PlatformIdentity.findByPk(identityId);
  const email = (identity as { primary_email?: string } | null)?.primary_email;
  if (email) {
    const enr = await Enrollment.findOne({ where: { email: { [Op.iLike]: email } } });
    if (enr) return (enr as { id: string }).id;
  }
  throw new GovMaterializeError('no_enrollment', 'The assigned builder has no enrollment. Assign an enrolled intern to create a monitored project.');
}

export async function materializeGovBuildProject(input: MaterializeGovProjectInput): Promise<MaterializeGovProjectResult> {
  if (!input.deliveryProjectId || !input.assigneeIdentityId || !Array.isArray(input.requirements) || input.requirements.length === 0) {
    throw new GovMaterializeError('bad_input', 'A delivery project, an assigned builder, and established requirements are required.');
  }
  const now = input.now ?? new Date();

  // 1. Owner: the assigned intern's enrollment.
  const enrollmentId = await resolveEnrollmentForIdentity(input.assigneeIdentityId);

  // 2. The SAME plan the Gantt showed (reuse the cached decomposition), then GATE it — a blocking plan would
  //    write rows that corrupt the board (e.g. a dangling blocked_by locks a task forever).
  const raw = await decomposeGovBuildPlanRaw({ requirements: input.requirements, title: input.title, buyer: input.buyer, buildSpec: input.buildSpec });
  if (raw.error || !raw.plan) throw new GovMaterializeError('decompose_error', raw.error ?? 'The AI build plan could not be generated right now.');
  const basePlan = raw.plan;
  const gate = gatePlan(basePlan);
  if (blockingViolations(gate.violations).length > 0) {
    throw new GovMaterializeError('plan_blocked', 'The generated build plan has blocking issues — re-generate the build plan before creating the project.');
  }
  // M2-T1: impose the gov three-release ladder (R0 Foundation / R1 Proposal / R2 Full build-out)
  // on the gated plan. Gov-only: the non-gov student path never reaches this function, so its
  // decomposer-emitted releases are unchanged. Reassigns release keys only (no story added/dropped),
  // so the gate computed above still holds.
  const plan = normalizeGovReleaseLadder(basePlan);

  // 3. Idempotent project: reuse the one already linked to this pursuit's solution_build track, else create+link.
  const track = await ContractTrack.findByPk(factoryId('track', [input.deliveryProjectId, 'solution_build']));
  let projectId = (track as { solution_student_project_id?: string | null } | null)?.solution_student_project_id ?? null;
  let created = false;
  if (!projectId) {
    let project: Project;
    try {
      // M2-T3: DETACHED create - a gov build is a monitored side-project and must not repoint the
      // enrollment's single active_project_id. That lets an intern own multiple gov projects at once
      // (a second would otherwise clobber the first) and stops a gov build from hijacking their primary
      // student project. The student "+ New project" flow is unchanged.
      project = await createDetachedProjectForEnrollment(enrollmentId);
    } catch (err: any) {
      if (/no associated program|program/i.test(String(err?.message ?? ''))) {
        throw new GovMaterializeError('no_program', "The assigned intern's enrollment has no program (its cohort is missing a program). Assign an intern enrolled in a cohort with a program.");
      }
      throw err;
    }
    project.name = input.projectName || input.title || `Gov build — ${input.canonicalOpportunityId}`;
    // M2-T2: park R2 (Full build-out) by default. withDefaultGovParking never overwrites an existing
    // parked list, so a re-materialize of an already-activated project does not re-park it.
    project.project_variables = withDefaultGovParking({ ...(project.project_variables || {}), kind: 'gov', gov_canonical_id: input.canonicalOpportunityId, gov_delivery_project_id: input.deliveryProjectId });
    await project.save();
    projectId = project.id as string;
    created = true;
    await linkGovBuildToStudentProject({
      deliveryProjectId: input.deliveryProjectId,
      studentProjectId: projectId,
      reason: `gov build materialized from pursuit ${input.canonicalOpportunityId}`,
      actorIdentityId: input.actorIdentityId ?? null,
    });
  }

  // Cockpit access: the admin's assignment of this project to the intern IS their authorization to build it, so
  // grant the intern the least-privilege builder role on the DELIVERY project when they cannot build it yet. Without it
  // the intern (and an admin viewing-as them) hits the membership-gated cockpit as a 404: materialize creates the
  // monitored project but never a delivery membership. Idempotent and non-destructive, mirroring the per-story
  // ensureAssigneeCanBuild, so re-running materialize backfills an already-assigned intern. Existing rows are never
  // changed: someone with only active internal non-building roles gets a builder row beside them, and a client,
  // observer, revoked or unknown role gets nothing. That refusal is quiet here and the project is still created
  // (a known follow-up, listed on PR 4913).
  // Translated into this module's own error so the route maps it (503, retryable) instead of falling through to a
  // bare 500. A failed grant is NOT survivable here: the project would exist and its own builder could not open it.
  try {
    await ensureAssigneeCanBuild(input.deliveryProjectId, input.assigneeIdentityId, input.actorIdentityId ?? null);
  } catch (err: any) {
    if (err?.name === 'AssignmentError' && err.reason === 'grant_failed') {
      throw new GovMaterializeError('grant_failed', `${err.message} The project is kept and reused on retry.`);
    }
    throw err;
  }

  // 4. Schedule + materialize (idempotent on (project_id, story_id); injects the STORY-000 Command Center
  //    and, via connectedDemo, the STORY-900 Connected Demo blocked_by STORY-000 — so a gov project ships a
  //    Command Center AND a connected demo as part of the build, exactly like the student path).
  //    Back-scheduled to finish the day before the deadline when one is known (owner's "day before" rule).
  const deadlineDate = input.deadline ? new Date(input.deadline) : null;
  const schedule = govSyntheticSchedule(plan, now, deadlineDate && !Number.isNaN(deadlineDate.getTime()) ? deadlineDate : null);
  const mat = await materializePlanAsTasks(projectId, enrollmentId, plan, { schedule, now, connectedDemo: true, proposalStories: true });

  // 5. Persist the REAL plan to build_plans so the repo-sync document path renders IT — the real
  //    requirements (REQ-001..), project name, dates and r0..rN releases — instead of the lossy,
  //    verifier-only reconstructPlanFromTasks fallback (which hardcodes requirements:[] and name:'').
  //    This closes the gap govBuildPublish.ts was a workaround for: the plan here IS the one the board
  //    was materialized from, so plan and board stay identical. Publish when no plan exists yet, OR when
  //    the existing published plan is that empty-requirements reconstruction, so a project materialized
  //    before this fix self-heals on a re-materialize; a good plan is left untouched (no churn).
  //    Best-effort: a persist failure never fails the materialize (the sync path falls back as before).
  try {
    const existing = await getPublishedPlan(projectId);
    const existingReqs = existing?.plan?.requirements;
    if (!existing || !Array.isArray(existingReqs) || existingReqs.length === 0) {
      const draft = await savePlanDraft(projectId, plan, { gate });
      await publishPlan(projectId, draft.version, draft.plan_sha256);
    }
  } catch { /* materialize still succeeds; the sync path falls back to the reconstruction as before */ }

  // 6. ENTER-BUILD blueprint: this is the ready_to_assign -> in_build transition (deriveGovPipelineStage reads
  //    `in_build` from the solution_build track's student-project link that step 3 just created). On that first
  //    materialize only, analyze the already-stored solicitation ZIP ONCE so the proposal blueprint + document set
  //    exist from the real solicitation BEFORE the intern can build — the intern never runs the ZIP step, and
  //    "Build all documents" never fires against a missing/stale structure. Gated on `created`, so a re-materialize
  //    or retry (which reuses the project, created=false) never re-bumps the blueprint version.
  //    FAIL-SOFT: a not-yet-uploaded ZIP (bundle_missing), an extraction failure, or any persistence error inside
  //    reanalyze must NEVER roll back the build-entry transition — swallow everything and log one structured line.
  if (created) {
    try {
      await reanalyzeProposalBlueprint(input.deliveryProjectId, input.actorIdentityId ?? null);
    } catch (err) {
      console.log(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'gov-project-materialization',
        event: 'blueprint_reanalyze_on_build_entry_skipped', outcome: 'partial',
        deliveryProjectId: input.deliveryProjectId,
        error_class: (err as { name?: string } | null)?.name ?? 'Error',
        message: (err as { message?: string } | null)?.message ?? String(err),
      }));
    }
  }

  return {
    projectId, created, enrollmentId,
    lists: mat.lists, tasks: mat.tasks,
    releaseCount: plan.releases.length, storyCount: plan.stories.length,
  };
}
