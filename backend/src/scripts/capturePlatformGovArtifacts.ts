import { sequelize } from '../config/database';
import { capturePlatformViewArtifacts } from '../services/factory/govPlatformCapture';

/**
 * capturePlatformGovArtifacts — screenshot ONE platform-built gov delivery project's fresh Command Center (STORY-000)
 * and Connected Demo (STORY-900) into gov_build_artifacts, so the case-study bridge links them into the Case Study as
 * figures. The "screenshots as figures" path (Ali's M2 decision). Run AFTER the platform build is ready.
 *
 * It mints a fresh 12h view token internally and shoots the pages now; it never persists the expiring url.
 *
 * Next steps after this (per project):
 *   1. create — node dist/scripts/createCaseStudyForProject.js --project=<deliveryProjectId> --apply
 *   2. sync   — POST /api/admin/case-studies/:id/sync  (re-links idempotently)
 *   3. approve — a human confirms the Case Study is true and fair (Ali's gate)
 *   4. publish — only then does /stories/:slug resolve
 *
 * Usage:
 *   node dist/scripts/capturePlatformGovArtifacts.js --project=<deliveryProjectId>            # dry run (default)
 *   node dist/scripts/capturePlatformGovArtifacts.js --project=<deliveryProjectId> --apply
 */

const ARGS = process.argv.slice(2);
const APPLY = ARGS.includes('--apply');

function argValue(name: string): string | null {
  const hit = ARGS.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : null;
}

const PROJECT = argValue('project');

async function main(): Promise<void> {
  if (!PROJECT) {
    console.error('Give --project=<deliveryProjectId>.');
    process.exit(1);
  }
  const deliveryProjectId = PROJECT;

  if (!APPLY) {
    console.log(JSON.stringify({
      event: 'capture_platform_gov_artifacts_plan',
      mode: 'dry-run',
      delivery_project_id: deliveryProjectId,
      would: [
        'mint a fresh 12h platform-view token for the monitored student project',
        'screenshot STORY-000 (Command Center) and STORY-900 (Connected Demo) into gov_build_artifacts (force)',
        'leave gov_build_demo untouched (the view token is never persisted)',
      ],
      note: 'Re-run with --apply to capture. The platform build must be in state "ready".',
    }, null, 2));
    return;
  }

  const result = await capturePlatformViewArtifacts(deliveryProjectId);
  console.log(JSON.stringify({ event: 'capture_platform_gov_artifacts_done', mode: 'apply', result }, null, 2));

  if (result.reason) {
    console.error(`Cannot capture: ${result.reason === 'no_build_track'
      ? 'no solution_build track or linked student project for this delivery project.'
      : 'the platform build is not ready (run the platform build first and wait for it to finish).'}`);
    process.exit(1);
  }

  // A run that resolved but captured neither page is a soft failure worth a non-zero exit for the operator.
  const capturedAny = result.commandCenter.status === 'captured' || result.demo.status === 'captured';
  if (!capturedAny) {
    console.error('Resolved the build but captured no page — see the statuses above.');
    process.exit(1);
  }
}

main()
  .then(() => sequelize.close())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('capturePlatformGovArtifacts failed:', err);
    process.exit(1);
  });
