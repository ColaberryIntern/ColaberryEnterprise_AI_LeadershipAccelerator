/**
 * govPlatformBuild — put a gov delivery project's solution build on the PLATFORM BUILD RUNNER, so its STORY-000
 * (Command Center) and STORY-900 (Connected Demo) are rebuilt fresh in the current spine format and HOSTED
 * platform-side. The hosted pages are then screenshotted (a later step) and bridged into a Case Study.
 *
 * ## The gap this closes
 *
 * A gov delivery project is materialized by `govProjectMaterialization`, which creates the monitored STUDENT project,
 * materializes its tasks, and publishes its real plan to `build_plans` — but it NEVER sets `setup_mode = 'platform'`
 * and NEVER calls `queuePlatformBuild`. So a gov build sits on `student` mode and the platform runner never builds or
 * hosts its Command Center / demo. This module is the explicit, idempotent trigger that fixes exactly that, reusing
 * the SAME writer (`saveIntake`) and the SAME queue (`queuePlatformBuild`) the client-demo path uses — it invents no
 * column and bypasses no gating.
 *
 * ## What it does (apply)
 *
 *   1. Resolves the STUDENT project via the `solution_build` ContractTrack (`solution_student_project_id`).
 *   2. Reads that project's PUBLISHED plan — the runner needs a plan version + hash to build from. No plan is a hard
 *      stop (the materialize step that publishes the plan has not run or failed).
 *   3. Sets the project's intake `setup_mode = 'platform'` through `saveIntake` (merging onto any existing intake, or
 *      creating a minimal faithful one when the gov path left none), so the project is genuinely in platform mode.
 *   4. Calls `queuePlatformBuild` with the resolved QueueInput. All of its gating (master switch, daily cap, one live
 *      run per project, three-failure ceiling) is respected unchanged.
 *
 * IDEMPOTENT. The intake write is an upsert; `queuePlatformBuild` returns `already_built_or_running` on a re-run and
 * does not spend again. FAIL-SOFT ONLY WHERE IT SHOULD BE: resolution failures (no track, no plan) are returned as
 * typed reasons for the caller/script to exit non-zero on; the queue's own non-error outcomes (cap, exhausted) are
 * reported, not thrown.
 */
import { ensureTraceId } from '../../utils/requestContext';
import type { QueueOutcome } from '../sbp/platformBuild/queue';

/** Resolution-level failures: the project cannot be built, and the CLI exits non-zero. */
export type GovPlatformBuildReason = 'no_build_track' | 'no_published_plan';

export interface GovBuildTarget {
  studentProjectId: string | null;
  enrollmentId: string | null;
  planVersion: number | null;
  planSha256: string | null;
  reason: GovPlatformBuildReason | null;
}

export interface TriggerGovPlatformBuildResult {
  deliveryProjectId: string;
  studentProjectId: string | null;
  enrollmentId: string | null;
  planVersion: number | null;
  /** Whether the intake's `setup_mode` was written to 'platform' this call. */
  setupModeWritten: boolean;
  /** The queue's decision, or null when resolution failed before queueing. */
  outcome: QueueOutcome | null;
  reason: GovPlatformBuildReason | null;
}

/**
 * Resolve the student project, its enrollment and its published plan for a gov DELIVERY project. Read-only; writes
 * nothing. Both the dry-run and the apply path use this so they report the same facts.
 */
export async function resolveGovBuildTarget(deliveryProjectId: string): Promise<GovBuildTarget> {
  const empty: GovBuildTarget = { studentProjectId: null, enrollmentId: null, planVersion: null, planSha256: null, reason: null };
  if (!deliveryProjectId) return { ...empty, reason: 'no_build_track' };

  const { default: ContractTrack } = await import('../../models/ContractTrack');
  const track = await ContractTrack.findOne({
    where: { delivery_project_id: deliveryProjectId, track_type: 'solution_build' },
  });
  const studentProjectId = (track as { solution_student_project_id?: string | null } | null)?.solution_student_project_id ?? null;
  if (!studentProjectId) return { ...empty, reason: 'no_build_track' };

  const { getPublishedPlan } = await import('../sbp/planStore');
  const plan = await getPublishedPlan(studentProjectId);
  if (!plan) return { ...empty, studentProjectId, reason: 'no_published_plan' };

  // Enrollment is metadata on the run (the intern who owns the monitored project). Best-effort: the project row, then
  // the existing intake, then null — queueRun stores null happily and the runner never reads it.
  let enrollmentId: string | null = null;
  const { default: Project } = await import('../../models/Project');
  const project = await Project.findByPk(studentProjectId);
  enrollmentId = (project as { enrollment_id?: string | null } | null)?.enrollment_id ?? null;

  return { studentProjectId, enrollmentId, planVersion: plan.version, planSha256: plan.plan_sha256, reason: null };
}

/**
 * Trigger a platform build for a gov delivery project. Resolves, sets platform mode, queues. Never silently
 * swallows a resolution failure — it returns the typed reason so the caller decides the exit code.
 */
export async function triggerGovPlatformBuild(deliveryProjectId: string): Promise<TriggerGovPlatformBuildResult> {
  const correlationId = ensureTraceId();
  const target = await resolveGovBuildTarget(deliveryProjectId);
  if (target.reason || !target.studentProjectId || target.planVersion == null || target.planSha256 == null) {
    return {
      deliveryProjectId, studentProjectId: target.studentProjectId, enrollmentId: target.enrollmentId,
      planVersion: target.planVersion, setupModeWritten: false, outcome: null, reason: target.reason ?? 'no_published_plan',
    };
  }

  const setupModeWritten = await writePlatformSetupMode(target.studentProjectId, target.enrollmentId);

  const { queuePlatformBuild } = await import('../sbp/platformBuild/queue');
  const outcome = await queuePlatformBuild({
    projectId: target.studentProjectId,
    enrollmentId: target.enrollmentId,
    planVersion: target.planVersion,
    planSha256: target.planSha256,
    correlationId,
    setupMode: 'platform',
  });

  return {
    deliveryProjectId, studentProjectId: target.studentProjectId, enrollmentId: target.enrollmentId,
    planVersion: target.planVersion, setupModeWritten, outcome, reason: null,
  };
}

/**
 * Set the project's intake `setup_mode = 'platform'` through `saveIntake` — the one writer of that column. Merges
 * onto an existing intake (preserving every other field), or creates a minimal faithful one when the gov materialize
 * path left none: a gov delivery build publishes its plan but writes no `build_intake` row. Returns false (and never
 * throws) if the write fails, because the build can still be queued with `setupMode: 'platform'` passed directly.
 */
async function writePlatformSetupMode(studentProjectId: string, enrollmentId: string | null): Promise<boolean> {
  try {
    const { getIntake, saveIntake } = await import('../sbp/planStore');
    const existing = await getIntake(studentProjectId);
    if (existing) {
      await saveIntake({ ...existing, setup_mode: 'platform' });
      return true;
    }
    // No intake from the gov path. Create one that reflects reality: the build is already published.
    const { default: Project } = await import('../../models/Project');
    const project = await Project.findByPk(studentProjectId);
    const name = (project as { name?: string | null } | null)?.name ?? null;
    await saveIntake({
      project_id: studentProjectId,
      enrollment_id: enrollmentId,
      idea: name || `Gov delivery build ${studentProjectId}`,
      name,
      status: 'published',
      setup_mode: 'platform',
    });
    return true;
  } catch (err) {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'gov-platform-build',
      event: 'gov_platform_build_setup_mode_write_failed', outcome: 'partial',
      error_class: (err as Error)?.name ?? 'Error',
      context: { studentProjectId, message: (err as Error)?.message },
    }));
    return false;
  }
}
