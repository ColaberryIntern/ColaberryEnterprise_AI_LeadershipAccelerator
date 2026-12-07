/**
 * reconcilePaysimple - what PaySimple collected, and how much of it we can tie to a member.
 *
 * WHY THIS EXISTS. The hosted payment page mints its own PaySimple customer and never writes
 * back to the enrollment row, so money can arrive without leaving a trace on the member record.
 * On 2026-12-03 the open house was described as producing seven or eight annual subscriptions;
 * three enrollments show as paid since 1 December. This script measures that gap instead of
 * arguing about it.
 *
 * WHAT IT WILL NOT DO. It never writes. It never moves a payment into revenue, and it never
 * attributes a payment by email. paysimpleChargeRules states the scope rule - "a payment is
 * linked only when our app recorded its id... Never by amount or email" - and
 * docs/PAYSIMPLE_PAYMENT_SYNC.md records why: a dry run matching on email "would falsely mark
 * 46 paid vs the 1 real membership", because the same gateway carries years of unrelated
 * bootcamp and tuition charges. The remainder is reported for a person to resolve, one at a
 * time, through the existing manual link path (paysimple_charges.link_source = 'manual').
 *
 * FAILURE PATH. Every read happens before anything is printed. A PaySimple outage or auth
 * failure exits non-zero with the error class rather than printing a total that is quietly
 * short, because a reconciliation that under-reports is worse than one that refuses. A single
 * customer lookup that fails costs that row its payer name and nothing else.
 *
 * Read-only and idempotent: running it twice prints the same report and changes nothing.
 *
 * Usage:
 *   npx ts-node src/scripts/reconcilePaysimple.ts                      # since 1st of this month
 *   npx ts-node src/scripts/reconcilePaysimple.ts --since=2026-12-01
 *   npx ts-node src/scripts/reconcilePaysimple.ts --since=2026-11-01 --until=2026-11-30
 *   npx ts-node src/scripts/reconcilePaysimple.ts --json               # machine-readable
 *
 * Requires PAYSIMPLE_API_USER / PAYSIMPLE_API_KEY (live READ access) and PAYSIMPLE_ENV=live.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { listRecentPayments, getCustomerById } from '../services/paysimpleService';
import { loadLinks } from '../services/paysimpleChargeLedgerService';
import { normalizeScheduleId } from '../services/paysimpleChargeRules';
import {
  KnownAttribution,
  ListedPayment,
  MemberIndexEntry,
  fmtUsd,
  reconcile,
  suggestHints,
  toCents,
} from '../services/paysimpleReconciliationRules';

/** How many unattributed payers we will look up by name. Bounded so a wide window cannot
 *  turn into hundreds of gateway calls. */
const MAX_CUSTOMER_LOOKUPS = 60;

const arg = (name: string): string | null => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

function parseWindow(): { since: Date; until: Date } {
  const now = new Date();
  const sinceRaw = arg('since');
  const untilRaw = arg('until');

  const since = sinceRaw
    ? new Date(`${sinceRaw}T00:00:00Z`)
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const until = untilRaw ? new Date(`${untilRaw}T23:59:59Z`) : now;

  if (Number.isNaN(since.getTime())) throw new Error(`--since is not a date: ${sinceRaw}`);
  if (Number.isNaN(until.getTime())) throw new Error(`--until is not a date: ${untilRaw}`);
  if (since > until) throw new Error(`--since (${since.toISOString()}) is after --until (${until.toISOString()})`);
  return { since, until };
}

/** Payment and schedule ids our app recorded, from the one query the ledger already uses. */
async function loadKnown(): Promise<KnownAttribution> {
  const links = await loadLinks();
  const paymentIds = new Set<string>();
  const scheduleIds = new Set<string>();
  for (const l of links) {
    if (!l.id) continue;
    if (l.kind === 'schedule') {
      const s = normalizeScheduleId(l.id);
      if (s) scheduleIds.add(s);
    } else {
      paymentIds.add(String(l.id).trim());
    }
  }
  return { paymentIds, scheduleIds };
}

/** Members we can show beside an unattributed payment. Name and email only. */
async function loadMembers(): Promise<MemberIndexEntry[]> {
  const rows = await sequelize.query<{ id: string; full_name: string | null; email: string | null }>(
    'SELECT id, full_name, email FROM enrollments',
    { type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({ enrollmentId: r.id, fullName: r.full_name, email: r.email }));
}

async function main(): Promise<void> {
  const { since, until } = parseWindow();
  const asJson = process.argv.includes('--json');

  await sequelize.authenticate();

  // Every read first. Nothing is printed until all of them have succeeded.
  const [known, members, raw] = await Promise.all([
    loadKnown(),
    loadMembers(),
    listRecentPayments({ since, maxPages: 40 }),
  ]);

  const listed: ListedPayment[] = raw.map((p) => ({
    id: String(p.Id),
    amountCents: toCents(p.Amount),
    status: String(p.Status ?? ''),
    paymentDate: p.PaymentDate ?? null,
    scheduleId: normalizeScheduleId(p.RecurringScheduleId),
    customerId: p.CustomerId === undefined || p.CustomerId === null ? null : String(p.CustomerId),
    customerName: [p.CustomerFirstName, p.CustomerLastName].filter(Boolean).join(' ').trim() || null,
  }));

  const report = reconcile(listed, known, since, until);

  // The list endpoint often omits the payer name. Fill it in for the rows a human must read,
  // bounded, and never let one failed lookup sink the report.
  const needsName = report.unattributedRows.filter((r) => !r.customerName && r.customerId).slice(0, MAX_CUSTOMER_LOOKUPS);
  for (const row of needsName) {
    const c = await getCustomerById(row.customerId as string);
    if (c) row.customerName = [c.FirstName, c.LastName].filter(Boolean).join(' ').trim() || null;
  }

  const hints = suggestHints(report.unattributedRows, members);
  const hintByPayment = new Map(hints.map((h) => [h.paymentId, h]));

  if (asJson) {
    console.log(JSON.stringify({ report, hints }, null, 2));
    await sequelize.close();
    return;
  }

  const w = `${report.windowStartIso.slice(0, 10)} to ${report.windowEndIso.slice(0, 10)}`;
  console.log('');
  console.log(`=== PaySimple reconciliation, ${w} ===`);
  console.log('');
  console.log(`  collected at PaySimple : ${fmtUsd(report.collected.amountCents)}  (${report.collected.count} payments)`);
  console.log(`    tied to a member     : ${fmtUsd(report.attributed.amountCents)}  (${report.attributed.count})`);
  console.log(`    NOT tied to anyone   : ${fmtUsd(report.unattributed.amountCents)}  (${report.unattributed.count})`);
  console.log('');
  console.log(`  failed or reversed     : ${fmtUsd(report.notCollected.amountCents)}  (${report.notCollected.count})`);
  console.log(`  outside the window     : ${fmtUsd(report.outOfWindow.amountCents)}  (${report.outOfWindow.count})`);
  console.log(`  payments listed        : ${report.listedCount}`);

  if (report.unattributedRows.length) {
    console.log('');
    console.log('  --- collected money we cannot tie to a member ---');
    console.log('  Each line needs a human. Nothing here has been linked or counted as revenue.');
    console.log('');
    for (const r of report.unattributedRows) {
      const h = hintByPayment.get(r.id);
      const when = r.paymentDate ? r.paymentDate.slice(0, 10) : 'no date';
      console.log(`  ${when}  ${fmtUsd(r.amountCents).padStart(11)}  payment ${r.id}  ${r.customerName ?? '(payer name unavailable)'}`);
      if (h) console.log(`              possible match, NOT applied: enrollment ${h.enrollmentId} ${h.email ?? ''}`);
    }
    console.log('');
    console.log('  To record one of these, confirm it with the payer first, then link it through');
    console.log("  the manual path (paysimple_charges.link_source = 'manual'). Never in bulk.");
  }
  console.log('');

  await sequelize.close();
}

main().catch(async (err: unknown) => {
  const e = err as { message?: string; error_class?: string; status?: number };
  console.error(
    `[reconcilePaysimple] FAILED (${e?.error_class ?? 'Error'}${e?.status ? ` ${e.status}` : ''}): ${e?.message ?? String(err)}`,
  );
  console.error('No totals printed. A reconciliation that under-reports is worse than one that refuses.');
  try { await sequelize.close(); } catch { /* already closed */ }
  process.exit(1);
});
