import { sequelize } from '../config/database';
import {
  describeStanding, readSendEmailEvidence, SEND_EMAIL_EVIDENCE_FLOOR, type EvidenceStanding,
} from '../services/maya/sendEmailEvidenceFloor';

/**
 * Where Maya's `sendEmail` capability stands against its evidence floor. READ-ONLY.
 *
 *   node dist/scripts/mayaEvidenceStanding.js
 *   node dist/scripts/mayaEvidenceStanding.js --json
 *
 * -- WHY A SCRIPT WHEN THE ROUTE ALREADY SERVES IT --
 *
 * The route needs an admin token. This answers "how far off are we" from the production host
 * with nothing but a shell, which is where the question actually gets asked, and it is the one
 * surface that works while the console is down.
 *
 * It reads two counts and prints them. No create, update or destroy is reachable from here, and
 * it cannot promote anything: the floor is a gate inside `changeState`, not something this file
 * can satisfy or waive.
 */

export function formatStanding(s: EvidenceStanding): string[] {
  const mark = (ok: boolean): string => (ok ? '[x]' : '[ ]');
  return [
    'Maya sendEmail - evidence floor standing',
    `floor     ${s.floor.decisions} decisions, at least ${s.floor.rejections} rejections (Ali, 2026-12-06)`,
    '',
    `${mark(s.decisionsShort === 0)} decisions   ${s.decisions} of ${s.floor.decisions}`
      + (s.decisionsShort > 0 ? `   - ${s.decisionsShort} short` : ''),
    `${mark(s.rejectionsShort === 0)} rejections  ${s.rejections} of ${s.floor.rejections}`
      + (s.rejectionsShort > 0 ? `   - ${s.rejectionsShort} short` : ''),
    '',
    // Said on every run, met or not: the floor is one prerequisite among several, and a clean
    // "[x] [x]" with no caveat beside it reads as permission to promote.
    s.meetsFloor
      ? 'MET. Not permission: GROWTH_JOURNEY_EXECUTION_ENABLED, R1 and the reviewed ledger rows'
      : 'NOT MET. A raise of sendEmail to live is refused until both lines are [x].',
    s.meetsFloor ? 'in docs/maya/MAYA_PROMOTION_CHECKLIST.md are separate and still stand.' : '',
    '',
    describeStanding(s),
  ].filter((l, i, all) => !(l === '' && all[i - 1] === ''));
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const json = argv.includes('--json');
  const unknown = argv.filter((a) => a !== '--json');
  if (unknown.length > 0) {
    throw new Error(`unknown argument: ${unknown[0]} (usage: mayaEvidenceStanding [--json])`);
  }
  const standing = await readSendEmailEvidence();
  if (json) {
    console.log(JSON.stringify({ floor: SEND_EMAIL_EVIDENCE_FLOOR, standing }, null, 2));
    return;
  }
  for (const line of formatStanding(standing)) console.log(line);
}

/* istanbul ignore next - the CLI entry point, exercised by running the script */
if (require.main === module) {
  main()
    .catch((e) => {
      console.error('FAILED:', e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    })
    // The pool is closed explicitly. A read-only script that leaves it open holds a connection
    // open in the container until somebody kills the process, which has already happened once
    // in this workstream.
    .finally(() => sequelize.close());
}
