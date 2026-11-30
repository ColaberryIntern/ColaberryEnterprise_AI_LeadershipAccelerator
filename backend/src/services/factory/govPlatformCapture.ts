/**
 * govPlatformCapture — screenshot a platform-built gov project's FRESH Command Center (STORY-000) and Connected Demo
 * (STORY-900) into `gov_build_artifacts`, so the existing case-study bridge (`caseStudyGovArtifactSource`) links them
 * into the Case Study as figures. This is the "screenshots as figures" path (Ali's decision at the M2 boundary): no
 * durable public demo link, no content-gate change — just the real pages, captured as images.
 *
 * ## Why this exists (the gap it closes)
 *
 * A platform-built gov project has NO durable public URL for either page:
 *   - the Connected Demo's durable `/api/public/demo` publish is refused by the content-safety gate for gov projects
 *     (the demo spec echoes the project's restricted requirement/data terms), and
 *   - the Command Center only ever has the 12-hour `/api/platform-view/<token>/` view token.
 * So the durable-URL capture path (`reprocessGovForCaseStudy` → gov_build_demo) can't shoot them. This module instead
 * mints a FRESH 12h view token (via `platformBuildForPortal`, the same mint the portal uses) and screenshots the two
 * pages NOW, within the window, straight into `gov_build_artifacts`.
 *
 * NEVER PERSISTS THE EXPIRING URL. The view-token url is passed directly to `captureStoryFromUrl`; it is never written
 * to `gov_build_demo`. A row in `gov_build_demo` is a durable share; a view token is not, and must not masquerade as
 * one.
 *
 * IDEMPOTENT. Both stories are captured at a CONSTANT commit marker (`PLATFORM_VIEW_COMMIT`), so a re-run overwrites
 * the one row per story (force) rather than accumulating a row per build. Safe to run twice.
 *
 * FAILURE-FIRST (root CLAUDE.md):
 *  1. On failure: resolution failures (no build track / student project, or the build is not ready) are returned as a
 *     typed reason — never thrown. A per-page capture failure is the capture layer's own fail-soft `failed` status.
 *  2. Retry: none internally; re-running is the retry, and idempotency makes it safe.
 *  3. Recovery: re-run after the platform build is ready (state === 'ready').
 *  4. Handled: no track, no student project, build still building / failed, a page the build didn't produce, and a
 *     non-allowlisted host (the capture layer skips it). NOT handled: the database being unavailable, which the
 *     caller's try/catch (CLI) turns into a non-zero exit.
 */
import { env } from '../../config/env';
import {
  captureStoryFromUrl,
  isAllowedDemoUrl,
  type CaptureResult,
} from './proposal/captureStoryArtifact';
import { COMMAND_CENTER_STORY_ID, CONNECTED_DEMO_STORY_ID } from './proposal/captureArtifactPaths';

/** The constant commit marker both platform-view captures use, so a re-run overwrites one row per story. */
export const PLATFORM_VIEW_COMMIT = 'platform-view';

export type GovPlatformCaptureReason =
  | 'no_build_track'      // no solution_build track or linked student project
  | 'not_ready';          // the platform build has not produced a ready Command Center yet

export interface GovPlatformCaptureResult {
  deliveryProjectId: string;
  studentProjectId: string | null;
  state: 'ready' | 'building' | 'failed' | null;
  commandCenter: { status: CaptureResult['status'] | 'no_url'; url: string | null };
  demo: { status: CaptureResult['status'] | 'no_url'; url: string | null };
  reason: GovPlatformCaptureReason | null;
}

/** Resolve the monitored student project for a gov delivery project via the solution_build track. */
async function resolveStudentProjectId(deliveryProjectId: string): Promise<string | null> {
  const { default: ContractTrack } = await import('../../models/ContractTrack');
  const track = await ContractTrack.findOne({ where: { delivery_project_id: deliveryProjectId, track_type: 'solution_build' } });
  return (track as { solution_student_project_id?: string | null } | null)?.solution_student_project_id ?? null;
}

/** Make a portal-relative platform-view path (`/api/platform-view/<token>/...`) absolute on the public host. */
function absolute(relative: string | null): string | null {
  if (!relative) return null;
  return `${env.publicAppUrl}${relative}`;
}

/**
 * Capture the fresh Command Center + Connected Demo for a platform-built gov delivery project into gov_build_artifacts.
 * Safe to call for any delivery project: one without a platform build returns `not_ready` and captures nothing.
 */
export async function capturePlatformViewArtifacts(deliveryProjectId: string): Promise<GovPlatformCaptureResult> {
  const result: GovPlatformCaptureResult = {
    deliveryProjectId,
    studentProjectId: null,
    state: null,
    commandCenter: { status: 'no_url', url: null },
    demo: { status: 'no_url', url: null },
    reason: null,
  };

  const studentProjectId = await resolveStudentProjectId(deliveryProjectId);
  if (!studentProjectId) return { ...result, reason: 'no_build_track' };
  result.studentProjectId = studentProjectId;

  const { platformBuildForPortal } = await import('../sbp/platformBuild/portalView');
  const view = await platformBuildForPortal(studentProjectId);
  if (!view || view.state !== 'ready') {
    return { ...result, state: view?.state ?? null, reason: 'not_ready' };
  }
  result.state = 'ready';

  const ccUrl = absolute(view.command_center_url);
  const demoUrl = absolute(view.demo_url);

  if (ccUrl && isAllowedDemoUrl(ccUrl)) {
    const cc = await captureStoryFromUrl(deliveryProjectId, COMMAND_CENTER_STORY_ID, ccUrl, PLATFORM_VIEW_COMMIT, { force: true });
    result.commandCenter = { status: cc.status, url: ccUrl };
  } else {
    result.commandCenter = { status: 'no_url', url: ccUrl };
  }

  if (demoUrl && isAllowedDemoUrl(demoUrl)) {
    const demo = await captureStoryFromUrl(deliveryProjectId, CONNECTED_DEMO_STORY_ID, demoUrl, PLATFORM_VIEW_COMMIT, { force: true });
    result.demo = { status: demo.status, url: demoUrl };
  } else {
    result.demo = { status: 'no_url', url: demoUrl };
  }

  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: 'info',
    service: 'gov-platform-capture',
    event: 'gov_platform_capture.capture',
    outcome: (result.commandCenter.status === 'captured' || result.demo.status === 'captured') ? 'success' : 'partial',
    delivery_project_id: deliveryProjectId,
    student_project_id: studentProjectId,
    command_center: result.commandCenter.status,
    demo: result.demo.status,
  }));

  return result;
}
