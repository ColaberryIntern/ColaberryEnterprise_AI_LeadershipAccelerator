/**
 * ONE-TIME REPAIR: mark the Synapse Connect card visits that were email link scanners, not people.
 *
 * Before live detection shipped (services/synapseConnect/connectScanner.ts), every email Ali sent produced a burst of
 * fake card visits: the recipient's mail scanner opened the signature link, the site link and the QR codes in attached
 * PDFs within seconds, each on a different source, none of which ever tapped anything. Ali approved filtering them
 * on 2026-12-30. The rule, the SQL and the four hand-marked sessions live in services/synapseConnect/scannerBackfill.ts.
 *
 * Dry run by default: the same statements in one transaction, ROLLED BACK, so the printout is exactly what --apply
 * writes. Idempotent: a second --apply marks 0. Prints session ids, source slugs and times only (no IPs exist here).
 *
 * Run (after the deploy that adds the columns):
 *   node dist/scripts/backfillConnectScannerSessions.js            # dry run, writes nothing
 *   node dist/scripts/backfillConnectScannerSessions.js --apply
 */
import { sequelize } from '../config/database';
import { runScannerBackfill, type BackfillResult } from '../services/synapseConnect/scannerBackfill';

export function formatBackfill(r: BackfillResult): string {
  const lines = [`=== Synapse Connect scanner backfill (${r.apply ? 'APPLY' : 'DRY RUN, rolled back'}) ===`];
  lines.push(`Hand-marked internal sessions ${r.apply ? 'moved' : 'that would move'} to scanner: ${r.moved.length}`);
  for (const id of r.moved) lines.push(`  ${id}`);
  lines.push(`Bursts found: ${r.groups.length}`);
  for (const g of r.groups) {
    lines.push(`  ${g.started_at.toISOString()}  ${g.sessions.length} sessions, ${g.to_mark.length} new: ${g.sessions.map((s) => `${s.slug ?? s.field_lead_source_id}${s.is_scanner ? '*' : ''}`).join(', ')}`);
  }
  lines.push(`Sessions ${r.apply ? 'marked' : 'that would be marked'} scanner: ${r.marked.length}  (* = already marked)`);
  return lines.join('\n');
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const unknown = process.argv.slice(2).filter((a) => a !== '--apply');
  if (unknown.length > 0) {
    console.error(`Unknown argument(s): ${unknown.join(' ')}. Use no arguments for a dry run, or --apply.`);
    process.exit(1);
  }
  const started = Date.now();
  const result = await runScannerBackfill(apply);
  console.log(formatBackfill(result));
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(), level: 'info', service: 'synapse-connect', event: 'scanner_backfill_finished', outcome: 'success',
    duration_ms: Date.now() - started, context: { apply, moved: result.moved.length, groups: result.groups.length, marked: result.marked.length },
  }));
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      console.error(JSON.stringify({
        timestamp: new Date().toISOString(), level: 'error', service: 'synapse-connect', event: 'scanner_backfill_failed', outcome: 'failure',
        error_class: (err as { errorClass?: string })?.errorClass || (err as Error)?.name || 'UnknownError',
        context: { message: (err as Error)?.message?.slice(0, 300) },
      }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
