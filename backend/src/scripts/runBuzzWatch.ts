/**
 * Run the Weekly Live buzz watch once, outside its 2 AM schedule (WL9.2).
 *
 *   node dist/scripts/runBuzzWatch.js --once
 *
 * Does exactly what the nightly job does, including the once-per-date guards, so a second run on the
 * same date checks nothing and sends nothing. Still needs WEEKLY_LIVE_BUZZ_WATCH_ENABLED=true; without
 * it the run prints "disabled" and touches nothing. Prints the run summary as JSON.
 */
import { sequelize } from '../config/database';
import { runBuzzWatch } from '../services/weeklyLive/buzzWatch/buzzWatchJob';

async function main(): Promise<void> {
  if (!process.argv.includes('--once')) {
    console.error('Usage: node dist/scripts/runBuzzWatch.js --once');
    process.exitCode = 2;
    return;
  }
  try {
    console.log(JSON.stringify(await runBuzzWatch(), null, 2));
  } finally {
    await sequelize.close();
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ level: 'error', service: 'backend', event: 'weekly_live.buzz_watch.script', outcome: 'failure', error_class: e instanceof Error ? e.name : 'Unknown', message: e instanceof Error ? e.message : String(e) }));
  process.exitCode = 1;
});
