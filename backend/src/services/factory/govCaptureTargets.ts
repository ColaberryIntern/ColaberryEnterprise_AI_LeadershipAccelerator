/**
 * govCaptureTargets — resolve the DURABLE, allowlisted URLs to screenshot for a platform-built gov project, and point
 * the capture engine at them. The capture itself (Playwright) is a later step; this only decides WHERE it will shoot.
 *
 * ## Why durable, not the portal's view token
 *
 * A platform-built project's pages are served under `/api/platform-view/<token>/`, and that token expires in 12 hours
 * (`platformBuild/viewToken.ts`). A capture target set now but shot later would be dead. So this resolves the DURABLE
 * addresses instead:
 *
 *   - Connected Demo (STORY-900): the public demo route `/api/public/demo/:token` (commit 19009f9a), which never
 *     expires until revoked. For a platform-built project the spec is ADOPTED from the stored build artifact
 *     (`platformDemoAdopt`) and the share enabled — exactly what `connectedDemoShareService.setConnectedDemoShare`
 *     does, which this reuses. Served on `enterprise.colaberry.ai` (env.publicAppUrl), whose host is already on the
 *     capture allowlist (`colaberry.ai`). No env/allowlist change is needed.
 *
 *   - Command Center (STORY-000): there is NO durable public link. Commit 19009f9a made ONLY the demo durable; the
 *     Command Center's only address remains the 12h view token. `setCommandCenterCapturePath` reads
 *     `project_variables.command_center_url` (a durable GitHub-Pages-style address) — which a platform-built-only gov
 *     project does not have. So this calls it and REPORTS its status: a `set` result means a durable allowlisted CC
 *     address genuinely existed (e.g. a Pages deploy); otherwise the Command Center has no durable capture target and
 *     the note says what would be needed. The allowlist is NEVER widened to paper over this.
 *
 * ADDITIVE, FAIL-SOFT. Never throws: every outcome is a typed status so the caller can report it. Idempotent: a
 * re-run re-enables an already-enabled demo (no second token) and re-sets the same capture paths.
 */
import { env } from '../../config/env';

export type GovDemoTargetStatus =
  | 'set'               // a durable, allowlisted public demo URL was resolved and stored
  | 'no_platform_demo'  // the platform build has not produced a demo spec to adopt yet
  | 'not_allowlisted'   // the resolved demo host is not on the allowlist (not expected on enterprise.colaberry.ai)
  | 'no_student_project'
  | 'error';

export type GovCommandCenterTargetStatus =
  | 'set'               // a durable, allowlisted Command Center URL was found and its capture path set
  | 'no_durable_url'    // no durable public Command Center address exists for a platform-built project
  | 'no_student_project'
  | 'error';

export interface GovCaptureTargets {
  deliveryProjectId: string;
  studentProjectId: string | null;
  demo: { status: GovDemoTargetStatus; url: string | null };
  commandCenter: { status: GovCommandCenterTargetStatus; url: string | null; note: string | null };
}

const CC_NO_DURABLE_NOTE =
  'No durable public Command Center link exists for a platform-built gov project — the only address is the 12h '
  + '/api/platform-view view token. Capturing STORY-000 durably needs either a new durable public Command Center '
  + 'route (escalate-tier, like /api/public/demo), or project_variables.command_center_url set to a durable '
  + 'allowlisted address. GOV_DEMO_HOST_ALLOWLIST was NOT widened.';

interface GovBuildOwner {
  studentProjectId: string;
  enrollmentId: string | null;
}

/** Resolve the monitored student project + its enrollment for a gov delivery project. Null when there is no build. */
async function resolveOwner(deliveryProjectId: string): Promise<GovBuildOwner | null> {
  const { default: ContractTrack } = await import('../../models/ContractTrack');
  const track = await ContractTrack.findOne({ where: { delivery_project_id: deliveryProjectId, track_type: 'solution_build' } });
  const studentProjectId = (track as { solution_student_project_id?: string | null } | null)?.solution_student_project_id ?? null;
  if (!studentProjectId) return null;
  const { default: Project } = await import('../../models/Project');
  const project = await Project.findByPk(studentProjectId);
  const enrollmentId = (project as { enrollment_id?: string | null } | null)?.enrollment_id ?? null;
  return { studentProjectId, enrollmentId };
}

/**
 * Ensure the student project's Connected Demo is published and return its absolute, durable, allowlisted capture URL.
 * Adopts the platform-built spec and enables the share through the production path.
 */
async function resolveDurableDemoUrl(owner: GovBuildOwner): Promise<{ status: GovDemoTargetStatus; url: string | null }> {
  try {
    const { setConnectedDemoShare } = await import('../connectedDemoShareService');
    const state = await setConnectedDemoShare(owner.enrollmentId ?? '', { project_id: owner.studentProjectId, enabled: true });
    if (!state.url) return { status: 'no_platform_demo', url: null };

    // state.url is the relative public demo path (publicDemoUrl form). Make it absolute on the public host so the
    // capture engine (which requires an https, allowlisted host) can navigate to it.
    const absolute = `${env.publicAppUrl}${state.url}`;
    const { isAllowedDemoUrl } = await import('./proposal/captureStoryArtifact');
    if (!isAllowedDemoUrl(absolute)) return { status: 'not_allowlisted', url: absolute };
    return { status: 'set', url: absolute };
  } catch (err) {
    const cls = (err as { error_class?: string } | null)?.error_class;
    // No platform demo to adopt and no data model to generate from: the build has not produced a demo yet.
    if (cls === 'DataModelRequired' || cls === 'NotFoundError') return { status: 'no_platform_demo', url: null };
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'gov-capture-targets',
      event: 'gov_capture_targets_demo_failed', outcome: 'partial',
      error_class: (err as Error)?.name ?? 'Error', context: { studentProjectId: owner.studentProjectId, message: (err as Error)?.message },
    }));
    return { status: 'error', url: null };
  }
}

/**
 * Resolve the capture targets for a platform-built gov project and point the capture engine at them.
 *   - demo URL (durable public demo)  -> setGovBuildDemo
 *   - Command Center URL              -> setCommandCenterCapturePath (durable allowlisted command_center_url, if any)
 */
export async function resolveGovCaptureTargets(deliveryProjectId: string): Promise<GovCaptureTargets> {
  const result: GovCaptureTargets = {
    deliveryProjectId,
    studentProjectId: null,
    demo: { status: 'no_student_project', url: null },
    commandCenter: { status: 'no_student_project', url: null, note: null },
  };

  const owner = await resolveOwner(deliveryProjectId);
  if (!owner) return result;
  result.studentProjectId = owner.studentProjectId;

  // Connected Demo (STORY-900): durable, allowlisted, stored on the delivery project's gov build demo.
  const demo = await resolveDurableDemoUrl(owner);
  result.demo = demo;
  if (demo.status === 'set' && demo.url) {
    try {
      const { setGovBuildDemo } = await import('./proposal/captureStoryArtifact');
      await setGovBuildDemo(deliveryProjectId, { demoUrl: demo.url });
    } catch (err) {
      result.demo = { status: 'error', url: demo.url };
      console.warn(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'warn', service: 'gov-capture-targets',
        event: 'gov_capture_targets_set_demo_failed', outcome: 'partial',
        error_class: (err as Error)?.name ?? 'Error', context: { deliveryProjectId },
      }));
    }
  }

  // Command Center (STORY-000): no durable public link exists for a platform-built project. Honor the existing
  // mechanism and report its verdict — a `set` means a durable allowlisted command_center_url genuinely existed.
  try {
    const { setCommandCenterCapturePath } = await import('./proposal/captureStoryArtifact');
    const cc = await setCommandCenterCapturePath(deliveryProjectId);
    if (cc.status === 'set') {
      result.commandCenter = { status: 'set', url: cc.commandCenterUrl ?? null, note: null };
    } else {
      // no_command_center | no_demo | host_not_allowlisted — all mean "no durable allowlisted CC capture target".
      result.commandCenter = { status: 'no_durable_url', url: cc.commandCenterUrl ?? null, note: CC_NO_DURABLE_NOTE };
    }
  } catch (err) {
    result.commandCenter = { status: 'error', url: null, note: CC_NO_DURABLE_NOTE };
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(), level: 'warn', service: 'gov-capture-targets',
      event: 'gov_capture_targets_command_center_failed', outcome: 'partial',
      error_class: (err as Error)?.name ?? 'Error', context: { deliveryProjectId },
    }));
  }

  return result;
}
