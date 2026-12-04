/**
 * Dry run of the carry-forward invites (openHouseCarryForward.ts): how many people who missed an
 * earlier Open House would get one invite to the next one, and why the others would not.
 * Writes nothing; the hourly Open House job books them for real once the next Open House is
 * 4 to 8 days away.
 *
 * Run (inside the backend container):
 *   node dist/scripts/previewCarryForwardInvites.js                  # as of now
 *   AS_OF=2026-12-10T16:00:00Z node dist/scripts/previewCarryForwardInvites.js   # as of a moment in the window
 *
 * Prints one JSON line of counts (no names or addresses).
 */
import { bookCarryForwardInvites } from '../services/openHouseCarryForward';

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const asOf = env.AS_OF ? new Date(env.AS_OF) : new Date();
  if (Number.isNaN(asOf.getTime())) {
    console.error(JSON.stringify({ event: 'carry_forward_preview', outcome: 'failure', error_class: 'ValidationError', message: 'AS_OF must be an ISO date-time' }));
    return 2;
  }
  const r = await bookCarryForwardInvites({ now: asOf, dryRun: true, log: () => undefined });
  console.log(JSON.stringify({ event: 'carry_forward_preview', as_of: asOf.toISOString(), ...r }));
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => { console.error(JSON.stringify({ event: 'carry_forward_preview', outcome: 'failure', error_class: err?.name || 'Error', message: String(err?.message || '').slice(0, 200) })); process.exit(1); });
}
