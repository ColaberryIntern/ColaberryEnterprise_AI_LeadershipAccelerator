import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { getPayment, listRecentPayments, PaySimplePayment } from './paysimpleService';
import { ChargeLink, LedgerPayment, isPaymentId, normalizeScheduleId, planLedger } from './paysimpleChargeRules';
import { ensurePaysimpleChargeSchema } from '../db/ensurePaysimpleChargeSchema';
import { skipForPaysimpleBlock } from './paysimpleBlockGuard';

/* ------------------------------------------------------------------ */
/*  PaySimple charge ledger sync                                        */
/*                                                                     */
/*  Reads PaySimple (GET only) and writes paysimple_charges. Never       */
/*  charges, refunds or changes anything in PaySimple, and never changes */
/*  a member's subscription or enrollment.                              */
/*                                                                     */
/*  Failure: every PaySimple read happens before any write. If the list */
/*  read fails, or looks truncated, nothing is written and the error is  */
/*  thrown; the digest then reports the ledger as stale rather than      */
/*  showing old numbers as current. A single payment that cannot be      */
/*  read keeps its last known row and is reported in `missing`. No       */
/*  retry inside a run: the next scheduled run tries again.              */
/*  Idempotent: one row per PaySimple payment id (upsert).              */
/* ------------------------------------------------------------------ */

const PAGE_SIZE = 200;
const MAX_PAGES = 60;
const MAX_DIRECT_READS = 100;
const LOOKBACK_PAD_MS = 3 * 86_400_000;

export interface ChargeSyncSummary {
  links: number;
  listed: number;
  rows: number;
  collectedRows: number;
  missing: string[];
  durationMs: number;
}

interface LinkRow { kind: 'payment' | 'schedule'; id: string; enrollment_id: string; subscription_id: string | null; source: ChargeLink['source'] }

const LINKS_SQL = `
  SELECT 'payment' AS kind, s.paysimple_payment_id AS id, s.enrollment_id, s.id AS subscription_id, 'subscription' AS source
    FROM subscriptions s
   WHERE s.plan IN ('annual', 'monthly') AND s.paysimple_payment_id IS NOT NULL
  UNION ALL
  SELECT 'schedule', s.paysimple_schedule_id, s.enrollment_id, s.id, 'schedule'
    FROM subscriptions s
   WHERE s.plan IN ('annual', 'monthly') AND s.paysimple_schedule_id IS NOT NULL
  UNION ALL
  SELECT 'payment', e.paysimple_payment_id, e.id, NULL, 'enrollment'
    FROM enrollments e
   WHERE e.paysimple_payment_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.enrollment_id = e.id AND s.plan IN ('annual', 'monthly'))
  UNION ALL
  SELECT 'payment', substring(ac.source_event_id from 'ps-payment-([0-9]+)'), ac.enrollment_id, NULL, 'deposit_credit'
    FROM account_credits ac
   WHERE ac.reason = 'open_house_deposit' AND ac.source_event_id ~ 'ps-payment-[0-9]+'
  UNION ALL
  SELECT 'payment', c.paysimple_payment_id, c.enrollment_id, c.subscription_id, 'manual'
    FROM paysimple_charges c
   WHERE c.link_source = 'manual'`;

const SINCE_SQL = `
  SELECT LEAST(
    (SELECT MIN(created_at) FROM subscriptions WHERE plan IN ('annual', 'monthly') AND paysimple_payment_id IS NOT NULL),
    (SELECT MIN(created_at) FROM account_credits WHERE reason = 'open_house_deposit'),
    (SELECT MIN(payment_date) FROM paysimple_charges)
  ) AS since`;

export async function loadLinks(): Promise<ChargeLink[]> {
  const rows = await sequelize.query<LinkRow>(LINKS_SQL, { type: QueryTypes.SELECT });
  return rows
    .map((r) => ({
      kind: r.kind,
      id: r.kind === 'schedule' ? normalizeScheduleId(r.id) : String(r.id ?? '').trim(),
      enrollmentId: r.enrollment_id,
      subscriptionId: r.subscription_id,
      source: r.source,
    }))
    .filter((l): l is ChargeLink => !!l.id && (l.kind === 'schedule' || isPaymentId(l.id)));
}

export function toLedgerPayment(p: PaySimplePayment): LedgerPayment {
  return {
    id: String(p.Id),
    amount: Number(p.Amount),
    status: String(p.Status ?? 'unknown'),
    paymentDate: p.PaymentDate ?? null,
    scheduleId: normalizeScheduleId(p.RecurringScheduleId),
  };
}

const UPSERT_SQL = `
  INSERT INTO paysimple_charges (paysimple_payment_id, enrollment_id, subscription_id, schedule_id, amount_cents,
         status, collected, payment_date, link_source, first_seen_at, last_synced_at)
  VALUES (:id, :enrollmentId, :subscriptionId, :scheduleId, :amountCents, :status, :collected, :paymentDate, :linkSource, NOW(), NOW())
  ON CONFLICT (paysimple_payment_id) DO UPDATE SET
    amount_cents = EXCLUDED.amount_cents,
    status = EXCLUDED.status,
    collected = EXCLUDED.collected,
    payment_date = EXCLUDED.payment_date,
    schedule_id = EXCLUDED.schedule_id,
    enrollment_id = CASE WHEN paysimple_charges.link_source = 'manual' THEN paysimple_charges.enrollment_id ELSE EXCLUDED.enrollment_id END,
    subscription_id = CASE WHEN paysimple_charges.link_source = 'manual' THEN paysimple_charges.subscription_id ELSE EXCLUDED.subscription_id END,
    link_source = CASE WHEN paysimple_charges.link_source = 'manual' THEN 'manual' ELSE EXCLUDED.link_source END,
    last_synced_at = NOW()`;

export async function syncPaysimpleCharges(): Promise<ChargeSyncSummary> {
  const started = Date.now();
  // During a PaySimple block cooldown, fail without calling: the digest then shows the
  // ledger as stale, by design, instead of this run knocking on a blocked gateway.
  if (skipForPaysimpleBlock('paysimple-charge-ledger')) {
    throw Object.assign(new Error('PaySimple block cooldown open; sync skipped'), { name: 'UpstreamUnavailable' });
  }
  // The table is created here, not at boot, so server.ts stays untouched. Idempotent.
  await ensurePaysimpleChargeSchema();
  const links = await loadLinks();
  const [{ since }] = await sequelize.query<{ since: string | null }>(SINCE_SQL, { type: QueryTypes.SELECT });
  if (!since) throw Object.assign(new Error('no app payments to sync'), { name: 'ContractViolation' });

  const listed = await listRecentPayments({
    since: new Date(Date.parse(since) - LOOKBACK_PAD_MS), pageSize: PAGE_SIZE, maxPages: MAX_PAGES,
  });
  if (listed.length >= PAGE_SIZE * MAX_PAGES) {
    throw Object.assign(new Error('PaySimple list hit the page cap; refusing a partial sync'), { name: 'ContractViolation' });
  }
  const payments = new Map(listed.map((p) => [String(p.Id), toLedgerPayment(p)]));

  // Linked ids older than the list window are read one at a time.
  const unseen = [...new Set(links.filter((l) => l.kind === 'payment' && !payments.has(l.id)).map((l) => l.id))];
  for (const id of unseen.slice(0, MAX_DIRECT_READS)) {
    try {
      payments.set(id, toLedgerPayment(await getPayment(id)));
    } catch (err: unknown) {
      const e = err as { name?: string; error_class?: string; message?: string };
      console.warn(JSON.stringify({ level: 'warn', service: 'paysimple-charge-ledger', event: 'payment_read_failed',
        error_class: e.error_class || e.name || 'Error', context: { paymentId: id } }));
    }
  }

  const plan = planLedger(links, payments);
  await sequelize.transaction(async (transaction) => {
    for (const r of plan.rows) {
      await sequelize.query(UPSERT_SQL, {
        transaction,
        replacements: {
          id: r.paysimplePaymentId, enrollmentId: r.enrollmentId, subscriptionId: r.subscriptionId,
          scheduleId: r.scheduleId, amountCents: r.amountCents, status: r.status, collected: r.collected,
          paymentDate: r.paymentDate, linkSource: r.linkSource,
        },
      });
    }
  });

  const summary: ChargeSyncSummary = {
    links: links.length, listed: listed.length, rows: plan.rows.length,
    collectedRows: plan.rows.filter((r) => r.collected).length, missing: plan.missing, durationMs: Date.now() - started,
  };
  console.log(JSON.stringify({ level: plan.missing.length ? 'warn' : 'info', service: 'paysimple-charge-ledger',
    event: 'charge_sync_complete', outcome: plan.missing.length ? 'partial' : 'success', duration_ms: summary.durationMs,
    context: { ...summary, missing: plan.missing.length } }));
  return summary;
}
