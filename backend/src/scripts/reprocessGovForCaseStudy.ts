import { sequelize } from '../config/database';
import {
  getGovBuildDemo, setGovBuildDemo, captureAllStoryArtifacts, setCommandCenterCapturePath,
  recaptureStory, isAllowedDemoUrl, COMMAND_CENTER_STORY_ID,
} from '../services/factory/proposal/captureStoryArtifact';

/**
 * reprocessGovForCaseStudy — the M1 "screenshots-only" reprocess engine for ONE gov delivery project.
 *
 * WHAT "SCREENSHOTS-ONLY" MEANS. This does NOT rebuild a proposal and does NOT re-materialize the project. It
 * (re)captures the project's working-software evidence — every build story's demo screen and the Command Center page
 * — so a Case Study made from this project carries real screenshots. The capture rows land in `gov_build_artifacts`;
 * the create/sync bridge (`caseStudyGovArtifactSource.linkGovBuildArtifacts`) then maps them into Case Study artifact
 * candidates.
 *
 * WHAT IT DOES, AND WHERE IT STOPS. It performs the capture half and then tells you the Case Study half:
 *
 *   capture   <- this script.
 *   1. create  — node dist/scripts/createCaseStudyForProject.js --project=<deliveryProjectId> --apply
 *                (the bridge runs inside create, so the screenshots captured here link automatically)
 *   2. sync    — POST /api/admin/case-studies/:id/sync  (re-links idempotently; nothing duplicates)
 *   3. approve — a human confirms the Case Study is true and fair
 *   4. publish — publish to the `enterprise` surface; only then does /stories/:slug resolve
 *
 * FLOW WHEN APPLIED:
 *   step 1 — confirm/set the demo URL. A good existing demo is KEPT (never overwritten). With none, the demo URL is
 *            derived as `<command_center_url>demo/` and set, if the Command Center host is allowlisted.
 *   step 2 — captureAllStoryArtifacts: re-shoot every STORY-* demo screen.
 *   step 3 — setCommandCenterCapturePath + recaptureStory('STORY-000'): shoot the Command Center ROOT.
 *
 * IDEMPOTENT. Re-running re-captures the same screens into the same rows and re-links nothing new. Safe to run twice.
 *
 * FAILURE-FIRST (root CLAUDE.md):
 *  1. On failure: per step. A capture failure is counted and reported, never thrown — the capture layer is fail-soft.
 *  2. Retry: none internally; re-running is the retry and idempotency makes it safe.
 *  3. Recovery: re-run.
 *  4. Handled: no demo + no Command Center URL (nothing to capture, reported), a disallowed Command Center host
 *     (skipped, allowlist untouched), a project with no build stories. NOT handled: the database being unavailable,
 *     which propagates and exits non-zero.
 *
 * Usage:
 *   node dist/scripts/reprocessGovForCaseStudy.js --project=<deliveryProjectId>            # dry run (default)
 *   node dist/scripts/reprocessGovForCaseStudy.js --project=<deliveryProjectId> --apply
 */

const ARGS = process.argv.slice(2);
const APPLY = ARGS.includes('--apply');

function argValue(name: string): string | null {
  const hit = ARGS.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : null;
}

const PROJECT = argValue('project');

/** `<command_center_url>demo/` — the demo lives one level below the Command Center root. */
function deriveDemoUrl(commandCenterUrl: string): string {
  return commandCenterUrl.endsWith('/') ? `${commandCenterUrl}demo/` : `${commandCenterUrl}/demo/`;
}

async function readCommandCenterUrl(deliveryProjectId: string): Promise<string | null> {
  const { default: DeliveryProject } = await import('../models/DeliveryProject');
  const project: any = await DeliveryProject.findByPk(deliveryProjectId);
  const vars = (project && project.project_variables) ? (project.project_variables as Record<string, unknown>) : {};
  const ccu = vars.command_center_url;
  return typeof ccu === 'string' && ccu.trim() ? ccu.trim() : null;
}

async function main(): Promise<void> {
  if (!PROJECT) {
    console.error('Give --project=<deliveryProjectId>.');
    process.exit(1);
  }
  const deliveryProjectId = PROJECT;

  const existingDemo = await getGovBuildDemo(deliveryProjectId);
  const ccUrl = await readCommandCenterUrl(deliveryProjectId);

  // STEP 1 — confirm/set the demo URL (never overwrite a good existing one).
  let demoUrl = existingDemo?.demoUrl ?? null;
  let demoAction: 'kept' | 'derived' | 'none' = demoUrl ? 'kept' : 'none';
  if (!demoUrl && ccUrl && isAllowedDemoUrl(deriveDemoUrl(ccUrl))) {
    demoUrl = deriveDemoUrl(ccUrl);
    demoAction = 'derived';
  }

  console.log(JSON.stringify({
    event: 'reprocess_gov_for_case_study_plan',
    mode: APPLY ? 'apply' : 'dry-run',
    delivery_project_id: deliveryProjectId,
    command_center_url: ccUrl,
    demo_url: demoUrl,
    demo_action: demoAction,
  }, null, 2));

  if (!demoUrl) {
    // Nothing to capture without a demo: no existing demo and no allowlisted Command Center to derive one from.
    console.log(JSON.stringify({
      event: 'reprocess_gov_for_case_study_skipped',
      reason: ccUrl ? 'command_center_host_not_allowlisted' : 'no_demo_and_no_command_center',
    }));
    console.log('Nothing to capture.');
    return;
  }

  if (!APPLY) {
    console.log(JSON.stringify({
      event: 'reprocess_gov_for_case_study_would_apply',
      would: [
        demoAction === 'derived' ? `set demo URL to ${demoUrl}` : 'keep existing demo URL',
        'capture all build-story screenshots',
        `set ${COMMAND_CENTER_STORY_ID} capture path to the Command Center root and capture it`,
      ],
    }, null, 2));
    printNextSteps(deliveryProjectId);
    return;
  }

  // APPLY. Write the derived demo URL only when there was none; a good existing demo is left untouched.
  if (demoAction === 'derived') {
    await setGovBuildDemo(deliveryProjectId, { demoUrl });
  }

  // STEP 2 — re-capture every build-story screen.
  const stories = await captureAllStoryArtifacts(deliveryProjectId);
  console.log(JSON.stringify({ event: 'reprocess_gov_for_case_study_stories', ...stories }));

  // STEP 3 — Command Center: point STORY-000 at the CC root, then shoot it.
  const cc = await setCommandCenterCapturePath(deliveryProjectId);
  let ccCapture: string = 'skipped';
  if (cc.status === 'set') {
    const r = await recaptureStory(deliveryProjectId, COMMAND_CENTER_STORY_ID);
    ccCapture = r.status;
  }
  console.log(JSON.stringify({ event: 'reprocess_gov_for_case_study_command_center', path_status: cc.status, capture_status: ccCapture }));

  console.log(JSON.stringify({
    event: 'reprocess_gov_for_case_study_done',
    mode: 'apply',
    stories_captured: stories.captured,
    stories_skipped: stories.skipped,
    stories_failed: stories.failed,
    command_center: ccCapture,
  }, null, 2));
  printNextSteps(deliveryProjectId);
}

function printNextSteps(deliveryProjectId: string): void {
  console.log(JSON.stringify({
    event: 'reprocess_gov_for_case_study_next_steps',
    next_steps: [
      `1. create  — node dist/scripts/createCaseStudyForProject.js --project=${deliveryProjectId} --apply`,
      '2. sync    — POST /api/admin/case-studies/:id/sync (re-links the screenshots idempotently)',
      '3. approve — a human confirms the Case Study is true and fair',
      '4. publish — publish to the `enterprise` surface; only then does /stories/:slug resolve',
    ],
  }, null, 2));
}

main()
  .then(() => sequelize.close())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('reprocessGovForCaseStudy failed:', err);
    process.exit(1);
  });
