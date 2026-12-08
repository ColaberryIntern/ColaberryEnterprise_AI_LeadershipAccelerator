/**
 * PAYSIMPLE SCHEDULE AUDIT - read-only. Sweeps the processor once and reports two things:
 *
 *   1. Cash the book produced, month by month. This is the figure the Revenue Room cost
 *      panel carries for the legacy DA subscription book.
 *   2. Every standing schedule graded healthy / intermittent / zombie, with the reason any
 *      schedule was spared.
 *
 * It writes nothing anywhere and calls no write endpoint. The suspension that acts on its
 * output is a separate script (`suspendZombieSchedules.ts`) which re-reads each schedule's
 * live state before touching it, so a stale audit file cannot cause a wrong write.
 *
 * WHY ONE SWEEP
 * -------------
 * On 2026-12-03 PaySimple's Cloudflare began answering our server with 403 "you have been
 * blocked" (see paysimpleBlockGuard.ts). Per-schedule payment queries would be ~140 calls
 * for the same answer this gets from one paged listing, so this groups a single sweep in
 * memory instead.
 *
 * WHAT IT REFUSES TO DO
 * ---------------------
 * It will not print a total it cannot stand behind. If the sweep does not reach back past
 * the start of the requested window, every monthly figure would be understated with no
 * outward sign, so the script exits non-zero and prints nothing but the reason. A quietly
 * short total in a funding conversation is the failure this guard exists to prevent.
 *
 * USAGE
 *   npx ts-node src/scripts/paysimpleScheduleAudit.ts [--months 12] [--window-months 6]
 *                                                     [--scope all|legacy] [--json out.json]
 *                                                     [--max-pages 60]
 *
 *   --months         how far back the cash series runs (default 12 complete months)
 *   --window-months  the window schedule health is judged over (default 6 complete months)
 *   --scope          `all` (default) reports every charge on the merchant account.
 *                    `legacy` keeps only charges on standing schedules our app did NOT
 *                    create - the legacy DA subscription book, and the only scope whose
 *                    cash figure belongs on the Revenue Room's `legacy_da` line. The
 *                    merchant account is shared, so `all` includes current membership
 *                    payments that the panel already counts on their own line, and
 *                    one-off charges that are not a subscription book at all.
 *   --json           also write the full audit, including the zombie list, to this path
 *
 * Failure modes handled: a truncated sweep (exit 2), an unreachable or blocked gateway
 * (exit 3, nothing printed as fact). Not handled: a schedule whose charges all predate
 * the sweep window - it is reported as having no activity, which is what the data says.
 */

import { writeFileSync } from 'fs';
import { listRecentPayments, PaySimplePayment } from '../services/paysimpleService';
import { normalizeScheduleId } from '../services/paysimpleChargeRules';
import { appOriginatedScheduleIds, appOriginatedPaymentIds } from '../services/appOriginatedSchedules';
import { sequelize } from '../config/database';
import {
  classifySchedules,
  monthlyTotals,
  suspendable,
  SchedulePayment,
  ScheduleHealth,
  MonthTotal,
  DEFAULT_THRESHOLDS,
} from '../services/paysimpleScheduleHealth';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function intArg(name: string, fallback: number): number {
  const raw = arg(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`--${name} must be a positive whole number, got "${raw}"`);
  }
  return n;
}

/** First instant of the current month, UTC. Every window ends at the last complete month. */
function startOfThisMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function monthsBefore(d: Date, months: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months, 1));
}

function money(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export interface AuditArtifact {
  generatedAt: string;
  scope: 'all' | 'legacy';
  /** Schedule ids excluded by `--scope legacy`, so the artifact records its own scoping. */
  appOriginatedSchedules: string[];
  /** App-recorded charges dropped from a legacy schedule, by payment id rather than schedule. */
  appRecordedChargesDropped: number;
  cashWindow: { start: string; end: string; months: number };
  healthWindow: { start: string; end: string; months: number };
  thresholds: typeof DEFAULT_THRESHOLDS;
  chargesSwept: number;
  oldestChargeSeen: string | null;
  undatedCharges: number;
  ignoredOneOffs: number;
  monthly: MonthTotal[];
  cashTotal: number;
  cashAverage: number;
  schedules: ScheduleHealth[];
  zombies: ScheduleHealth[];
}

async function main(): Promise<void> {
  const cashMonths = intArg('months', 12);
  const healthMonths = intArg('window-months', 6);
  const maxPages = intArg('max-pages', 60);
  const jsonPath = arg('json');
  const scope = arg('scope') ?? 'all';
  if (scope !== 'all' && scope !== 'legacy') {
    throw new Error(`--scope must be "all" or "legacy", got "${scope}"`);
  }

  const now = new Date();
  // Both windows end at the last instant before the current (incomplete) month, so a
  // part-month never drags an average down.
  const windowEnd = new Date(startOfThisMonth(now).getTime() - 1);
  const cashStart = monthsBefore(startOfThisMonth(now), cashMonths);
  const healthStart = monthsBefore(startOfThisMonth(now), healthMonths);
  // Sweep to whichever window reaches further back.
  const sweepSince = cashStart < healthStart ? cashStart : healthStart;

  console.log(`PaySimple schedule audit, read-only. Generated ${now.toISOString()}`);
  console.log(`Scope:         ${scope}`);
  console.log(`Cash series:   ${cashStart.toISOString().slice(0, 10)} to ${windowEnd.toISOString().slice(0, 10)} (${cashMonths} complete months)`);
  console.log(`Health window: ${healthStart.toISOString().slice(0, 10)} to ${windowEnd.toISOString().slice(0, 10)} (${healthMonths} complete months)`);
  console.log('');

  let raw: PaySimplePayment[];
  try {
    raw = await listRecentPayments({ since: sweepSince, pageSize: 200, maxPages });
  } catch (err: unknown) {
    const e = err as { errorClass?: string; message?: string };
    console.error(`REFUSING TO REPORT: the sweep failed (${e.errorClass ?? 'unknown'}). ${e.message ?? String(err)}`);
    process.exit(3);
    return;
  }

  // The payment id rides along so `--scope legacy` can drop an individual charge our app
  // recorded on a schedule it did not create. The health rules never read it; it is an
  // extra property on a structurally compatible object, which is why SchedulePayment does
  // not need widening for it.
  const payments: Array<SchedulePayment & { paymentId: string }> = raw.map((p) => ({
    scheduleId: normalizeScheduleId(p.RecurringScheduleId),
    status: p.Status,
    amount: p.Amount,
    paymentDate: p.PaymentDate,
    paymentId: String(p.Id ?? '').trim(),
  }));

  // Coverage check. The sweep pages most-recent-first and stops once it passes `since`,
  // so proof it reached far enough is a charge OLDER than the window start. Without one,
  // every monthly figure below would be understated and nothing would say so.
  const datedMs = payments
    .map((p) => (p.paymentDate ? Date.parse(p.paymentDate) : NaN))
    .filter((n) => Number.isFinite(n));
  const oldestMs = datedMs.length ? Math.min(...datedMs) : null;

  if (oldestMs === null || oldestMs > sweepSince.getTime()) {
    console.error('REFUSING TO REPORT: the sweep did not reach the start of the window.');
    console.error(`  Oldest charge seen: ${oldestMs === null ? 'none' : new Date(oldestMs).toISOString()}`);
    console.error(`  Window needs back to: ${sweepSince.toISOString()}`);
    console.error(`  Swept ${raw.length} charges over at most ${maxPages} pages.`);
    console.error('  Raise --max-pages and run again. Every total would otherwise be short.');
    process.exit(2);
    return;
  }

  // Scoping happens AFTER the coverage check, never before: the check proves the sweep
  // reached back far enough, and a filter that removed the oldest charge would make a
  // complete sweep look truncated.
  let scoped: Array<SchedulePayment & { paymentId: string }> = payments;
  let appIds: string[] = [];
  let appPaymentCount = 0;
  if (scope === 'legacy') {
    const ids = await appOriginatedScheduleIds();
    // Both halves of the scope-by-origin rule, not just the schedule half. A charge our
    // app recorded is ours even when it sat on a schedule our app did not create, and
    // counting it as legacy double-counts it against the panel line that already has it.
    // Measured 2026-12-08: exactly one such charge, $250 on legacy schedule 3988812.
    const paymentIds = await appOriginatedPaymentIds();
    appIds = [...ids].sort();
    const before = scoped.length;
    // Keep only charges on a standing schedule that is not ours. One-off charges are
    // dropped too: a subscription book is schedules, and the one-offs on this account are
    // hosted-page checkouts and manual charges, which belong on other lines.
    scoped = scoped.filter((p) => p.scheduleId !== null && !ids.has(p.scheduleId));
    const beforePaymentFilter = scoped.length;
    scoped = scoped.filter((p) => !paymentIds.has(p.paymentId));
    appPaymentCount = beforePaymentFilter - scoped.length;
    console.log(`Scope "legacy": ${appIds.length} app-originated schedule(s) excluded.`);
    console.log(`${before - scoped.length} of ${before} charges dropped (ours, or one-offs).`);
    console.log(`  of those, ${appPaymentCount} were app-recorded charges on a legacy schedule.`);
    console.log('');
  }

  const monthly = monthlyTotals(scoped, { windowStart: cashStart, windowEnd });
  const cashTotal = monthly.reduce((s, m) => s + m.collectedDollars, 0);
  // Divided by the months REQUESTED, not the months that happen to carry activity, so a
  // silent month lowers the average instead of vanishing from it.
  const cashAverage = cashTotal / cashMonths;

  const health = classifySchedules(scoped, {
    windowStart: healthStart,
    windowEnd,
    nowMs: now.getTime(),
  });
  const zombies = suspendable(health.schedules);

  console.log(`Swept ${raw.length} charges. Oldest ${new Date(oldestMs).toISOString().slice(0, 10)}.`);
  if (health.undatedCharges) console.log(`${health.undatedCharges} charge(s) had no readable date and were excluded.`);
  console.log('');

  console.log(scope === 'legacy'
    ? 'CASH COLLECTED BY MONTH - legacy standing schedules only (the DA subscription book)'
    : 'CASH COLLECTED BY MONTH - every charge on the merchant account, all origins');
  console.log('month      collected      charges    failed         fails');
  for (const m of monthly) {
    console.log(
      `${m.month}   ${money(m.collectedDollars).padStart(12)}  ${String(m.collectedCount).padStart(8)}  `
      + `${money(m.failedDollars).padStart(12)}  ${String(m.failedCount).padStart(6)}`,
    );
  }
  const failTotal = monthly.reduce((s, m) => s + m.failedDollars, 0);
  const failCount = monthly.reduce((s, m) => s + m.failedCount, 0);
  const okCount = monthly.reduce((s, m) => s + m.collectedCount, 0);
  console.log('');
  console.log(`Collected over ${cashMonths} complete months: ${money(cashTotal)}`);
  console.log(`Average per month:                  ${money(cashAverage)}`);
  console.log(`Attempted and failed:               ${money(failTotal)} across ${failCount} charges`);
  if (okCount + failCount > 0) {
    console.log(`Failure rate by charge count:       ${((failCount / (okCount + failCount)) * 100).toFixed(1)}%`);
  }
  console.log('');

  const byVerdict = (v: string) => health.schedules.filter((s) => s.verdict === v);
  const sum = (rows: ScheduleHealth[], f: (r: ScheduleHealth) => number) => rows.reduce((s, r) => s + f(r), 0);
  console.log(`SCHEDULE HEALTH over ${healthMonths} complete months`);
  console.log('group          count    collected        failed');
  for (const v of ['healthy', 'intermittent', 'zombie', 'inconclusive'] as const) {
    const rows = byVerdict(v);
    if (!rows.length) continue;
    console.log(
      `${v.padEnd(14)} ${String(rows.length).padStart(5)}  ${money(sum(rows, (r) => r.collectedDollars)).padStart(13)}  `
      + `${money(sum(rows, (r) => r.failedDollars)).padStart(13)}`,
    );
  }
  console.log('');
  console.log(`Thresholds: ${DEFAULT_THRESHOLDS.minFailures}+ failures, first activity ${DEFAULT_THRESHOLDS.minAgeDays}+ days ago, charged within ${DEFAULT_THRESHOLDS.recentDays} days.`);
  console.log('');

  console.log(`ZOMBIES: ${zombies.length} schedule(s) collecting nothing and still being billed`);
  if (zombies.length) {
    console.log('schedule    failures   failed $      first activity   last charged');
    for (const z of zombies) {
      console.log(
        `${z.scheduleId.padEnd(11)} ${String(z.failedCount).padStart(8)}  ${money(z.failedDollars).padStart(11)}  `
        + `${z.firstActivity.slice(0, 10)}       ${z.lastActivity.slice(0, 10)}`,
      );
    }
    console.log('');
    console.log(`Together they failed ${money(sum(zombies, (r) => r.failedDollars))} and collected nothing.`);
    const totalFailed = sum(health.schedules, (r) => r.failedDollars);
    if (totalFailed > 0) {
      console.log(`That is ${((sum(zombies, (r) => r.failedDollars) / totalFailed) * 100).toFixed(1)}% of all failed dollars on ${((zombies.length / health.schedules.length) * 100).toFixed(1)}% of schedules.`);
    }
  }

  if (jsonPath) {
    const artifact: AuditArtifact = {
      generatedAt: now.toISOString(),
      scope,
      appOriginatedSchedules: appIds,
      appRecordedChargesDropped: appPaymentCount,
      cashWindow: { start: cashStart.toISOString(), end: windowEnd.toISOString(), months: cashMonths },
      healthWindow: { start: healthStart.toISOString(), end: windowEnd.toISOString(), months: healthMonths },
      thresholds: DEFAULT_THRESHOLDS,
      chargesSwept: raw.length,
      oldestChargeSeen: new Date(oldestMs).toISOString(),
      undatedCharges: health.undatedCharges,
      ignoredOneOffs: health.ignoredOneOffs,
      monthly,
      cashTotal: Math.round(cashTotal * 100) / 100,
      cashAverage: Math.round(cashAverage * 100) / 100,
      schedules: health.schedules,
      zombies,
    };
    writeFileSync(jsonPath, JSON.stringify(artifact, null, 2));
    console.log('');
    console.log(`Audit written to ${jsonPath}`);
  }
}

main()
  .catch((err) => {
    console.error('Audit failed:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  // `--scope legacy` opens a database connection, and sequelize's pool keeps the event
  // loop alive after the work is done: the first run of this script wrote its artifact in
  // full and then hung indefinitely, which through a buffering pipe looks exactly like a
  // script that never finished. Closing the pool is what lets the process exit.
  .finally(async () => {
    try {
      await sequelize.close();
    } catch {
      // Nothing to close when --scope all never opened a connection.
    }
  });
