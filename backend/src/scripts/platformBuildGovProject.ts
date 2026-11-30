import { sequelize } from '../config/database';
import { platformBuildOn } from '../services/sbp/platformBuild/queue';
import { resolveGovBuildTarget, triggerGovPlatformBuild } from '../services/factory/govPlatformBuild';

/**
 * platformBuildGovProject — put ONE gov delivery project's solution build on the platform build runner, so its
 * STORY-000 (Command Center) and STORY-900 (Connected Demo) are rebuilt fresh in the current spine format and HOSTED
 * platform-side (the capture + case-study bridge are later steps).
 *
 * WHAT IT DOES, AND WHERE IT STOPS. It resolves the gov delivery project's monitored STUDENT project (via the
 * `solution_build` ContractTrack), sets that project's intake `setup_mode = 'platform'`, and queues a platform build
 * through `queuePlatformBuild` — respecting ALL of its gating. It does NOT widen any allowlist, capture anything, or
 * create a Case Study. After the build is hosted, continue with:
 *
 *   1. targets — resolve durable capture URLs (resolveGovCaptureTargets)
 *   2. capture — node dist/scripts/reprocessGovForCaseStudy.js --project=<deliveryId> --apply
 *   3. create / sync / approve / publish the Case Study (see reprocessGovForCaseStudy's next steps)
 *
 * IDEMPOTENT. The intake write is an upsert; a re-run that finds a live run reports `already_built_or_running` and
 * spends nothing. Safe to run twice.
 *
 * FAILURE-FIRST (root CLAUDE.md):
 *  1. On failure: resolution failures (no solution_build track / linked student project, or no published plan) are
 *     reported and exit non-zero. The queue is fail-soft and returns a reason, never throws.
 *  2. Retry: none internally; re-running is the retry, and idempotency makes it safe.
 *  3. Recovery: fix the cause (materialize the build so it has a published plan; turn SBP_PLATFORM_BUILD on) and re-run.
 *  4. Handled: no track, no plan, master switch off, cap reached, already running, attempts exhausted. NOT handled:
 *     the database being unavailable, which propagates and exits non-zero.
 *
 * Usage:
 *   node dist/scripts/platformBuildGovProject.js --project=<deliveryProjectId>            # dry run (default)
 *   node dist/scripts/platformBuildGovProject.js --project=<deliveryProjectId> --apply
 */

const ARGS = process.argv.slice(2);
const APPLY = ARGS.includes('--apply');

function argValue(name: string): string | null {
  const hit = ARGS.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : null;
}

const PROJECT = argValue('project');

/** True only when something went genuinely wrong (bad input, resolution failed, or the dispatch itself errored). */
function isHardError(reason: string | null, outcome: string | null): boolean {
  if (reason) return true;
  return outcome === 'error' || outcome === 'dispatch_failed';
}

async function main(): Promise<void> {
  if (!PROJECT) {
    console.error('Give --project=<deliveryProjectId>.');
    process.exit(1);
  }
  const deliveryProjectId = PROJECT;

  const target = await resolveGovBuildTarget(deliveryProjectId);
  console.log(JSON.stringify({
    event: 'platform_build_gov_project_plan',
    mode: APPLY ? 'apply' : 'dry-run',
    delivery_project_id: deliveryProjectId,
    student_project_id: target.studentProjectId,
    enrollment_id: target.enrollmentId,
    plan_version: target.planVersion,
    platform_build_switch: platformBuildOn() ? 'on' : 'off',
    resolution_reason: target.reason,
  }, null, 2));

  if (target.reason) {
    console.error(`Cannot build: ${target.reason === 'no_build_track'
      ? 'no solution_build track or linked student project for this delivery project.'
      : 'the student project has no published plan (materialize the build first).'}`);
    process.exit(1);
  }

  if (!APPLY) {
    console.log(JSON.stringify({
      event: 'platform_build_gov_project_would_apply',
      would: [
        `set project ${target.studentProjectId} intake setup_mode='platform'`,
        `queue a platform build from plan v${target.planVersion}`,
        platformBuildOn() ? 'the runner is enabled' : 'NOTE: SBP_PLATFORM_BUILD is off — the queue will no-op (flag_off)',
      ],
    }, null, 2));
    return;
  }

  const result = await triggerGovPlatformBuild(deliveryProjectId);
  console.log(JSON.stringify({
    event: 'platform_build_gov_project_done',
    mode: 'apply',
    student_project_id: result.studentProjectId,
    plan_version: result.planVersion,
    setup_mode_written: result.setupModeWritten,
    outcome: result.outcome,
  }, null, 2));

  if (isHardError(result.reason, result.outcome)) {
    process.exit(1);
  }
}

main()
  .then(() => sequelize.close())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('platformBuildGovProject failed:', err);
    process.exit(1);
  });
