/**
 * SUSPEND ZOMBIE SCHEDULES - stops standing schedules that collect nothing and are still
 * being billed every month.
 *
 * WHY
 * ---
 * Measured read-only on 2026-12-08 (C10.10): of 138 legacy standing schedules charged over
 * the six complete months to 30 November 2026, 49 collected NOTHING while failing $72,894.
 * That is 36% of the book producing 77% of all failed dollars. Nobody cancels a schedule
 * when a customer stops paying, so the billed base is far larger than the paying base, and
 * the gateway re-presents a dead card every month forever.
 *
 * Run against production on 2026-12-07: 42 suspended, 1 already expired, 0 failed. Run
 * again on 2026-12-08 after `ReverseNSF` was read as the failure it is: 6 more suspended,
 * 43 skipped as already off, 0 failed. The second run is also the proof that this script is
 * idempotent - the 42 from the day before came back `Suspended` and were skipped untouched.
 *
 * WHAT "SUSPEND" MEANS HERE
 * ------------------------
 * `PUT /v4/recurringpayment/{id}/suspend`. At PaySimple this is a STATE CHANGE, not a
 * delete: the schedule and its history remain readable and the state can be reversed. That
 * is why this script suspends rather than deletes - a mistake stays recoverable.
 *
 * SAFETY, IN THE ORDER IT IS APPLIED
 * ----------------------------------
 *  1. Dry run is the DEFAULT. Nothing is written without `--execute`.
 *  2. Only schedules the audit graded `zombie` are even considered. That grading is in
 *     `paysimpleScheduleHealth.ts` and is deliberately strict: nothing collected, no
 *     refund or void, no charge still in flight, 3+ genuine failures, first activity 120+
 *     days ago, and still being charged within the last 45 days.
 *  3. Every schedule's LIVE state is re-read immediately before it is touched. A stale
 *     audit file therefore cannot cause a wrong write, and only a positively `active`
 *     reading is acted on - `unknown` is skipped, never assumed active
 *     (`paysimpleScheduleState.ts`).
 *  4. `--max N` caps a run. The first real pass should be small.
 *  5. Calls are paced, and the run ABORTS on the first sign of a gateway block, a rate
 *     limit, or an auth failure. PaySimple's Cloudflare began 403-blocking this server on
 *     2026-12-03 (see paysimpleBlockGuard.ts); hammering it with 86 calls is how a block
 *     gets extended.
 *  6. Every action and every skip is written to a ledger file, so what was suspended can
 *     be listed and reversed.
 *
 * IDEMPOTENT: re-running suspends nothing twice. A schedule already suspended reads back
 * as `inactive` and is skipped. A run that aborts half way can simply be run again.
 *
 * FAILURE MODES
 * -------------
 *  - Gateway blocked / rate limited / auth failure: abort immediately, report how many
 *    were done, exit 4. Re-run later; completed suspensions are not repeated.
 *  - A single schedule erroring: recorded as `failed` and the run CONTINUES, because one
 *    bad record should not strand the rest. Three consecutive failures abort the run.
 *  - Unreadable audit file or one with no zombies: exit 1 without calling PaySimple.
 *  - NOT handled: a customer who starts paying again between the audit and the run. The
 *    live re-read catches a schedule that was suspended or ended, but a schedule that
 *    collected successfully yesterday still reads `active`. Keep the audit fresh; run it
 *    the same day.
 *
 * USAGE
 *   # 1. audit, read-only, writes the list
 *   node dist/scripts/paysimpleScheduleAudit.js --scope legacy --json /tmp/audit.json
 *   # 2. see exactly what would happen (no writes)
 *   node dist/scripts/suspendZombieSchedules.js --from /tmp/audit.json
 *   # 3. do it, smallest batch first
 *   node dist/scripts/suspendZombieSchedules.js --from /tmp/audit.json --execute --max 5
 */

import { readFileSync, writeFileSync } from 'fs';
import { getRecurringSchedule, suspendRecurringSchedule } from '../services/paysimpleRecurring';
import { readScheduleState, maySuspend, ScheduleState } from '../services/paysimpleScheduleState';

/** Shape this script needs from the audit artifact. Validated, never trusted. */
interface AuditZombie {
  scheduleId: string;
  verdict: string;
  collectedCount: number;
  failedCount: number;
  failedDollars: number;
  lastActivity: string;
}

type Outcome = 'suspended' | 'skipped_not_active' | 'skipped_unknown_state' | 'failed' | 'dry_run';

interface LedgerEntry {
  scheduleId: string;
  outcome: Outcome;
  liveState: ScheduleState;
  evidence: string;
  failedDollars: number;
  at: string;
  error?: string;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function has(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * True for a gateway condition that must stop the whole run rather than be retried:
 * a Cloudflare block, a rate limit, or an auth failure. Continuing through any of these
 * makes the situation worse, not better.
 */
function isAbortCondition(err: unknown): string | null {
  const e = err as { errorClass?: string; status?: number; message?: string };
  if (e?.status === 429 || e?.errorClass === 'RateLimitError') return 'rate limited';
  if (e?.status === 401) return 'authentication failed';
  if (e?.status === 403) return 'gateway refused (403 - possible Cloudflare block)';
  if (/you have been blocked|cloudflare/i.test(e?.message ?? '')) return 'Cloudflare block page';
  return null;
}

/**
 * Reads and validates the audit artifact. Returns only entries the audit itself graded
 * `zombie`; anything else in the file is ignored rather than trusted, so pointing this at
 * the wrong JSON cannot suspend a healthy schedule.
 */
export function zombiesFromAudit(parsed: unknown): AuditZombie[] {
  const a = parsed as { zombies?: unknown };
  if (!a || typeof a !== 'object' || !Array.isArray(a.zombies)) {
    throw new Error('audit file has no "zombies" array - is this a schedule audit artifact?');
  }
  const out: AuditZombie[] = [];
  for (const raw of a.zombies as unknown[]) {
    const z = raw as Partial<AuditZombie>;
    if (typeof z.scheduleId !== 'string' || z.scheduleId.trim() === '') continue;
    if (z.verdict !== 'zombie') continue;
    // A zombie that shows any collection is a contradiction in the file, not a candidate.
    if (typeof z.collectedCount !== 'number' || z.collectedCount !== 0) continue;
    out.push({
      scheduleId: z.scheduleId.trim(),
      verdict: z.verdict,
      collectedCount: z.collectedCount,
      failedCount: typeof z.failedCount === 'number' ? z.failedCount : 0,
      failedDollars: typeof z.failedDollars === 'number' ? z.failedDollars : 0,
      lastActivity: typeof z.lastActivity === 'string' ? z.lastActivity : '',
    });
  }
  return out;
}

async function main(): Promise<void> {
  const fromPath = arg('from');
  const execute = has('execute');
  const delayMs = Number(arg('delay-ms') ?? 1500);
  const max = arg('max') === undefined ? Infinity : Number(arg('max'));
  const ledgerPath = arg('ledger');

  if (!fromPath) {
    console.error('Required: --from <audit.json>. Produce it with paysimpleScheduleAudit.js --json.');
    process.exit(1);
    return;
  }
  if (!Number.isFinite(delayMs) || delayMs < 250) {
    console.error('--delay-ms must be at least 250. Pacing is what keeps the gateway from blocking us.');
    process.exit(1);
    return;
  }

  let zombies: AuditZombie[];
  try {
    zombies = zombiesFromAudit(JSON.parse(readFileSync(fromPath, 'utf8')));
  } catch (err) {
    console.error(`Cannot read ${fromPath}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
    return;
  }

  if (zombies.length === 0) {
    console.error('The audit lists no zombie schedules. Nothing to do, and nothing was called.');
    process.exit(1);
    return;
  }

  const batch = zombies.slice(0, Number.isFinite(max) ? max : undefined);
  console.log(execute
    ? '*** EXECUTING: schedules will be suspended at PaySimple. ***'
    : 'DRY RUN. No schedule will be changed. Add --execute to act.');
  console.log(`Audit:    ${fromPath}`);
  console.log(`Zombies:  ${zombies.length} in the file, ${batch.length} in this run${Number.isFinite(max) ? ` (--max ${max})` : ''}`);
  console.log(`Pacing:   ${delayMs}ms between calls`);
  console.log('');

  const ledger: LedgerEntry[] = [];
  let suspended = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  let aborted: string | null = null;

  for (const [i, z] of batch.entries()) {
    const prefix = `[${i + 1}/${batch.length}] schedule ${z.scheduleId}`;
    if (i > 0) await sleep(delayMs);

    // Re-read live state. This is the check that makes a stale audit harmless.
    let raw: unknown;
    try {
      raw = await getRecurringSchedule(z.scheduleId);
    } catch (err) {
      const abort = isAbortCondition(err);
      if (abort) { aborted = `${abort} while reading ${z.scheduleId}`; break; }
      const message = err instanceof Error ? err.message : String(err);
      console.log(`${prefix}: READ FAILED - ${message}`);
      ledger.push({
        scheduleId: z.scheduleId, outcome: 'failed', liveState: 'unknown',
        evidence: 'read failed', failedDollars: z.failedDollars,
        at: new Date().toISOString(), error: message,
      });
      failed++;
      if (++consecutiveFailures >= 3) { aborted = 'three consecutive failures'; break; }
      continue;
    }
    consecutiveFailures = 0;

    const reading = readScheduleState(raw);
    if (!maySuspend(reading)) {
      const outcome: Outcome = reading.state === 'unknown' ? 'skipped_unknown_state' : 'skipped_not_active';
      console.log(`${prefix}: SKIP (${reading.state}) - ${reading.evidence}`);
      ledger.push({
        scheduleId: z.scheduleId, outcome, liveState: reading.state,
        evidence: reading.evidence, failedDollars: z.failedDollars, at: new Date().toISOString(),
      });
      continue;
    }

    if (!execute) {
      console.log(`${prefix}: WOULD SUSPEND - active (${reading.evidence}), `
        + `${z.failedCount} failures worth $${z.failedDollars.toFixed(2)}, last charged ${z.lastActivity.slice(0, 10)}`);
      ledger.push({
        scheduleId: z.scheduleId, outcome: 'dry_run', liveState: reading.state,
        evidence: reading.evidence, failedDollars: z.failedDollars, at: new Date().toISOString(),
      });
      continue;
    }

    try {
      await suspendRecurringSchedule(z.scheduleId);
      console.log(`${prefix}: SUSPENDED (was ${reading.evidence})`);
      ledger.push({
        scheduleId: z.scheduleId, outcome: 'suspended', liveState: reading.state,
        evidence: reading.evidence, failedDollars: z.failedDollars, at: new Date().toISOString(),
      });
      suspended++;
    } catch (err) {
      const abort = isAbortCondition(err);
      const message = err instanceof Error ? err.message : String(err);
      ledger.push({
        scheduleId: z.scheduleId, outcome: 'failed', liveState: reading.state,
        evidence: reading.evidence, failedDollars: z.failedDollars,
        at: new Date().toISOString(), error: message,
      });
      failed++;
      if (abort) { aborted = `${abort} while suspending ${z.scheduleId}`; break; }
      console.log(`${prefix}: SUSPEND FAILED - ${message}`);
      if (++consecutiveFailures >= 3) { aborted = 'three consecutive failures'; break; }
    }
  }

  console.log('');
  console.log(execute ? 'RESULT' : 'DRY RUN RESULT');
  if (execute) console.log(`  suspended:              ${suspended}`);
  else console.log(`  would suspend:          ${ledger.filter((l) => l.outcome === 'dry_run').length}`);
  console.log(`  skipped, already off:   ${ledger.filter((l) => l.outcome === 'skipped_not_active').length}`);
  console.log(`  skipped, state unknown: ${ledger.filter((l) => l.outcome === 'skipped_unknown_state').length}`);
  console.log(`  failed:                 ${failed}`);
  const stopped = ledger.filter((l) => l.outcome === 'dry_run' || l.outcome === 'suspended');
  console.log(`  monthly retries stopped: $${(stopped.reduce((s, l) => s + l.failedDollars, 0) / 6).toFixed(2)} a month of failed charges`);

  if (ledgerPath) {
    writeFileSync(ledgerPath, JSON.stringify({
      ranAt: new Date().toISOString(), executed: execute, auditFile: fromPath,
      aborted, entries: ledger,
    }, null, 2));
    console.log(`  ledger written to ${ledgerPath}`);
  }

  if (aborted) {
    console.error('');
    console.error(`ABORTED: ${aborted}`);
    console.error(`${suspended} schedule(s) were suspended before stopping. Re-running is safe: `
      + 'those are already off and will be skipped.');
    process.exit(4);
    return;
  }
  // A run where everything was skipped because it is ALREADY off is the idempotent case
  // and is a clean success - that is exactly what re-running looks like. Only complain
  // when nothing was acted on for a reason that needs an operator: a state this code
  // could not read, or an error.
  const alreadyOff = ledger.filter((l) => l.outcome === 'skipped_not_active').length;
  const unreadable = ledger.filter((l) => l.outcome === 'skipped_unknown_state').length;
  if (alreadyOff === batch.length && batch.length > 0) {
    console.log('');
    console.log('Every schedule in the audit is already off. Nothing needed doing.');
    return;
  }
  if (unreadable + failed === batch.length && batch.length > 0) {
    console.error('');
    console.error('Nothing could be acted on: every schedule failed or returned a state this '
      + 'code cannot read. Re-run the audit and check the reasons above.');
    process.exit(5);
  }
}

// Guarded so the validation helpers above can be imported and tested without the script
// running - and, more to the point, without a test import ever reaching PaySimple.
if (require.main === module) {
  main().catch((err) => {
    console.error('Run failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
