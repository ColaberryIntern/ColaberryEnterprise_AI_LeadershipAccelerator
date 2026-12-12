/**
 * reapStaleGovExtractions - close out the extraction jobs already orphaned (RND-26).
 *
 * WHY A SCRIPT AS WELL AS THE LAZY REAP
 * `startGovExtraction` now reaps before it decides whether a job is in flight, which
 * fixes this permanently for every FUTURE upload. It does nothing for the rows already
 * sitting there, because it only reaps the qualification being uploaded to. Production
 * held 8 of them, aged 215 to 874 hours, across 8 different qualifications. Waiting for
 * someone to re-upload to each of the eight is not a plan.
 *
 * So this is the one-shot sweep. It calls exactly the same function the service calls,
 * unscoped, so there is no second implementation of the rule to drift.
 *
 * WHAT IT DOES NOT DO
 * It does not delete anything, does not touch a completed job, and does not re-run any
 * extraction. It writes `status: 'failed'`, a message telling the reader to upload the
 * ZIP again, and `completed_at` - which is the field that stops the row being reused as
 * in-flight and stops the board reading it as "analyzing".
 *
 * IDEMPOTENT
 * The reap's own WHERE clause requires `queued`/`running`, so a row it already closed no
 * longer matches. Running this twice reports 0 the second time. Safe to re-run, safe to
 * run while the app is serving.
 *
 * Run (dry run, writes nothing):
 *   docker exec -i accelerator-backend node dist/scripts/reapStaleGovExtractions.js
 * Apply:
 *   docker exec -i accelerator-backend node dist/scripts/reapStaleGovExtractions.js --apply
 */
import { Op } from 'sequelize';
import { sequelize } from '../config/database';
import GovExtractionJob from '../models/GovExtractionJob';
import {
  reapStaleGovExtractions,
  staleBefore,
  GOV_EXTRACTION_STALE_AFTER_MS,
} from '../services/factory/proposal/govExtractionReaper';

const APPLY = process.argv.includes('--apply');

/** What the reap WOULD touch, read before anything is written. */
async function candidates() {
  return GovExtractionJob.findAll({
    attributes: ['id', 'qualification_key', 'sha256', 'status', 'created_at'],
    where: {
      status: { [Op.in]: ['queued', 'running'] },
      created_at: { [Op.lt]: staleBefore() },
    },
    order: [['created_at', 'ASC']],
  });
}

async function main(): Promise<void> {
  const rows = await candidates();
  const hours = (d: Date) => ((Date.now() - new Date(d).getTime()) / 3_600_000).toFixed(1);

  console.log('');
  console.log(`  mode          ${APPLY ? 'APPLY' : 'DRY RUN'}`);
  console.log(`  stale after   ${GOV_EXTRACTION_STALE_AFTER_MS / 60000} minutes`);
  console.log(`  candidates    ${rows.length}`);
  console.log('');

  for (const r of rows) {
    console.log(
      `  ${APPLY ? 'reaping  ' : 'would-reap'}  ${String(r.sha256).slice(0, 12)}  ` +
      `${r.status.padEnd(8)}  ${String(hours(r.created_at)).padStart(7)}h  ${r.qualification_key}`,
    );
  }

  if (!rows.length) {
    console.log('  Nothing to do. No extraction job is stuck.');
  } else if (APPLY) {
    const reaped = await reapStaleGovExtractions();
    console.log('');
    console.log(`  reaped        ${reaped}`);
    // Read back rather than trust the count: the point of the sweep is that none is left.
    const left = await candidates();
    console.log(`  still stale   ${left.length}  ${left.length === 0 ? '(clean)' : '(UNEXPECTED)'}`);
    if (left.length > 0) {
      await sequelize.close();
      process.exit(1);
    }
  } else {
    console.log('');
    console.log('  Re-run with --apply to write.');
  }

  console.log('');
  await sequelize.close();
}

if (require.main === module) {
  main().catch((err: any) => {
    console.error(`[reapStaleGovExtractions] ${err?.error_class || 'Error'}: ${err?.message}`);
    process.exit(1);
  });
}
