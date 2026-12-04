/**
 * Read one Open House's Zoom participant report and count Zoom joiners as attended
 * (openHouseZoomAttendance.ts). The hourly Open House job does the same for the last two days;
 * this script is for a specific session, any age (first use: Dec 3, adb9de2c).
 *
 * Run (inside the backend container):
 *   SESSION_ID=<live_sessions.id> node dist/scripts/importOpenHouseZoomAttendance.js           # dry run: Zoom read, counts only
 *   SESSION_ID=<live_sessions.id> node dist/scripts/importOpenHouseZoomAttendance.js --apply   # store matches, promote to attended
 *
 * Prints one JSON line of counts (no names, emails or phone numbers). Idempotent: a second
 * --apply stores and promotes nothing new.
 *
 * Undo (by hand, if ever needed): promoted people's old missed rows carry metadata
 * reclassified='true' (pending ones also blocked_reason 'reclassified_attended'), and the new
 * attended rows are ordinary follow-up rows for the session created at the run time.
 */
import { importZoomAttendance } from '../services/openHouseZoomAttendance';

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const sid = String(env.SESSION_ID || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(sid)) {
    console.error(JSON.stringify({ event: 'zoom_attendance_import', outcome: 'failure', error_class: 'ValidationError', message: 'SESSION_ID (a live_sessions uuid) is required' }));
    return 2;
  }
  const apply = argv.includes('--apply');
  const r = await importZoomAttendance(sid, { dryRun: !apply, log: () => undefined });
  console.log(JSON.stringify({ event: 'zoom_attendance_import', mode: apply ? 'apply' : 'dry_run', session_id: sid, ...r }));
  return r.outcome === 'scope_missing' || r.outcome === 'zoom_error' ? 1 : 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => { console.error(JSON.stringify({ event: 'zoom_attendance_import', outcome: 'failure', error_class: err?.name || 'Error', message: String(err?.message || '').slice(0, 200) })); process.exit(1); });
}
