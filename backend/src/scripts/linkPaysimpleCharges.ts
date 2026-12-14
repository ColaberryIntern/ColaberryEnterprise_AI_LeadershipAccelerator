/**
 * Records PaySimple charges whose payment id our app lost, so the charge ledger counts them.
 *
 * subscriptions.paysimple_payment_id is overwritten on each renewal, so some real membership
 * charges have no recorded id. This adds them to paysimple_charges as link_source 'manual',
 * but only after checking each one against PaySimple: the charge must be collected, its
 * customer id must already be stored on that member's enrollment or subscription, and its
 * amount must equal one of that member's plan prices (or a first charge after credit).
 * Anything that fails a check is refused and reported, never written.
 *
 * Input: a JSON file NOT kept in the repo (it names members):
 *   [{ "paymentId": "123", "enrollmentId": "uuid", "subscriptionId": "uuid|null", "note": "why" }]
 *
 * Run (dry run, the default): node dist/scripts/linkPaysimpleCharges.js <file.json>
 * Write:                     node dist/scripts/linkPaysimpleCharges.js <file.json> --apply
 *
 * Idempotent: INSERT ... ON CONFLICT DO NOTHING on the payment id. Read-only toward PaySimple.
 */
import fs from 'fs';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../config/database';
import { getPayment } from '../services/paysimpleService';
import { isCollectedStatus, isPaymentId, normalizeScheduleId } from '../services/paysimpleChargeRules';
import { ensurePaysimpleChargeSchema } from '../db/ensurePaysimpleChargeSchema';

export interface ManualLinkRequest { paymentId: string; enrollmentId: string; subscriptionId: string | null; note: string }
export interface MemberBilling { customerIds: string[]; priceCents: number[] }
export interface PaymentFacts { status: string; amountCents: number; customerId: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRequests(raw: unknown): ManualLinkRequest[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) throw new Error('expected a list of 1 to 200 links');
  return raw.map((r: Record<string, unknown>, i) => {
    const sub = r.subscriptionId === null || r.subscriptionId === undefined ? null : String(r.subscriptionId);
    if (!isPaymentId(String(r.paymentId ?? '')) || !UUID.test(String(r.enrollmentId ?? '')) || (sub && !UUID.test(sub))
        || typeof r.note !== 'string' || r.note.trim().length < 10) {
      throw new Error(`link ${i + 1} is malformed (paymentId digits, enrollmentId uuid, note of 10+ characters)`);
    }
    return { paymentId: String(r.paymentId), enrollmentId: String(r.enrollmentId), subscriptionId: sub, note: r.note.trim() };
  });
}

/** Why a link must be refused, or null when every check passes. Pure. */
export function refusalReason(p: PaymentFacts, member: MemberBilling): string | null {
  if (!isCollectedStatus(p.status)) return `PaySimple status is ${p.status}, not collected`;
  if (!p.customerId || !member.customerIds.includes(p.customerId)) return 'charge is on a customer this member never had';
  if (!member.priceCents.includes(p.amountCents)) return `amount ${p.amountCents / 100} is not one of this member's plan prices`;
  return null;
}

async function memberBilling(enrollmentId: string): Promise<MemberBilling> {
  const rows = await sequelize.query<{ cid: string | null; price: number | null }>(
    `SELECT paysimple_customer_id AS cid, NULL::int AS price FROM enrollments WHERE id = :id
     UNION ALL
     SELECT paysimple_customer_id, amount_cents FROM subscriptions WHERE enrollment_id = :id AND plan IN ('annual', 'monthly')
     UNION ALL
     SELECT NULL, amount_cents - COALESCE(applied_credit_cents, 0) + COALESCE(surcharge_cents, 0) FROM subscriptions
      WHERE enrollment_id = :id AND plan IN ('annual', 'monthly')
        AND (COALESCE(applied_credit_cents, 0) > 0 OR COALESCE(surcharge_cents, 0) > 0)`,
    { type: QueryTypes.SELECT, replacements: { id: enrollmentId } });
  return {
    customerIds: [...new Set(rows.map((r) => r.cid).filter((v): v is string => !!v).map(String))],
    priceCents: [...new Set(rows.map((r) => r.price).filter((v): v is number => v !== null).map(Number))],
  };
}

async function main(): Promise<void> {
  const [file, flag] = process.argv.slice(2);
  if (!file) throw new Error('usage: linkPaysimpleCharges.js <file.json> [--apply]');
  const apply = flag === '--apply';
  const requests = parseRequests(JSON.parse(fs.readFileSync(file, 'utf8')));
  await ensurePaysimpleChargeSchema();
  let written = 0; let existing = 0; let refused = 0;
  for (const req of requests) {
    const raw = await getPayment(req.paymentId);
    const payment: PaymentFacts = {
      status: String(raw.Status ?? 'unknown'),
      amountCents: Math.round(Number(raw.Amount) * 100),
      customerId: raw.CustomerId == null ? null : String(raw.CustomerId),
    };
    const why = refusalReason(payment, await memberBilling(req.enrollmentId));
    const tail = req.paymentId.slice(-4);
    if (why) { refused += 1; console.log(`REFUSED ..${tail}: ${why}`); continue; }
    if (!apply) { console.log(`OK (dry run) ..${tail} $${payment.amountCents / 100} ${payment.status}`); continue; }
    const inserted = await sequelize.query<{ paysimple_payment_id: string }>(
      `INSERT INTO paysimple_charges (paysimple_payment_id, enrollment_id, subscription_id, schedule_id, amount_cents,
              status, collected, payment_date, link_source, link_note)
       VALUES (:id, :enrollmentId, :subscriptionId, :scheduleId, :amountCents, :status, TRUE, :paymentDate, 'manual', :note)
       ON CONFLICT (paysimple_payment_id) DO NOTHING
       RETURNING paysimple_payment_id`,
      { type: QueryTypes.SELECT, replacements: {
        id: req.paymentId, enrollmentId: req.enrollmentId, subscriptionId: req.subscriptionId,
        scheduleId: normalizeScheduleId(raw.RecurringScheduleId), amountCents: payment.amountCents,
        status: payment.status, paymentDate: raw.PaymentDate ?? null, note: req.note } });
    if (inserted.length) { written += 1; console.log(`LINKED ..${tail}`); } else { existing += 1; console.log(`ALREADY IN LEDGER ..${tail}`); }
  }
  console.log(JSON.stringify({ event: 'manual_link_done', apply, requested: requests.length, written, existing, refused }));
  if (refused > 0) process.exitCode = 2;
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err));
      console.error(JSON.stringify({ event: 'manual_link_failed', error_class: e.name, message: e.message }));
      process.exitCode = 1;
    })
    .finally(() => sequelize.close());
}
