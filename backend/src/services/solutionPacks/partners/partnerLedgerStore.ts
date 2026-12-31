import { Op, QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../../config/database';
import AlumniReferral from '../../../models/AlumniReferral';
import ReferralActivityEvent from '../../../models/ReferralActivityEvent';
import ReferralCommission from '../../../models/ReferralCommission';
import { centsToDollars, COMMISSION_RATE_PCT, dollarsToCents, MAX_COMMISSION_MONTHS, type CommissionStatus } from './partnerRules';

/**
 * The partner commission ledger (SP2.2), kept in the EXISTING alumni referral tables, so the partner's own referral
 * dashboard (earnings, referral list) shows it with no second system:
 *
 * - The customer: one alumni_referrals row (profile_id = the partner, referral_type 'introduced', status 'enrolled',
 *   company_name = the customer, contact name and email lowercased, lead_id null so the interaction bridge ignores it).
 * - The terms: one referral_activity_events row on it, event_type 'enrollment_completed', metadata
 *   { kind: 'solution_pack_customer', source_id, source_slug, pack_slug, monthly_fee_cents, commission_rate_pct, max_months }.
 *   This is what marks a referral as a pack customer and ties it to the partner's code.
 * - The money: one referral_commissions row per billed month (at most 12), deal_value = the monthly fee and
 *   commission_amount = 10% of it (both dollars, the legacy columns), payment_status 'pending'. Month n is the n-th row
 *   by created_at, id.
 *
 * Idempotency: a customer is unique per (pack, contact email). There is no unique index on these legacy tables, so
 * every write runs inside withLock: a Postgres advisory transaction lock on that key, then read-then-write in the same
 * transaction. A status change is a conditional UPDATE (WHERE payment_status = the expected one), so two clicks
 * cannot both win. Failure: any error rolls the whole transaction back (no half-recorded customer).
 */
export const CUSTOMER_KIND = 'solution_pack_customer';
export const TERMS_EVENT = 'enrollment_completed';

export interface CustomerRecord {
  referral_id: string; profile_id: string; source_id: string; source_slug: string; pack_slug: string;
  customer_name: string; contact_email: string; monthly_fee_cents: number; created_at: Date;
}
export interface CommissionRecord {
  id: string; referral_id: string; profile_id: string; amount_cents: number; monthly_fee_cents: number;
  payment_status: string; approved_at: Date | null; paid_at: Date | null; created_at: Date;
}
export interface NewCustomer extends Omit<CustomerRecord, 'referral_id' | 'created_at'> { contact_name: string }

export interface LedgerTx {
  findCustomer(packSlug: string, email: string): Promise<CustomerRecord | null>;
  createCustomer(c: NewCustomer): Promise<CustomerRecord>;
  commissionsOf(referralIds: readonly string[]): Promise<CommissionRecord[]>;
  addCommission(c: { referral_id: string; profile_id: string; monthly_fee_cents: number; amount_cents: number }): Promise<CommissionRecord>;
}
export interface LedgerStore {
  withLock<T>(key: string, fn: (tx: LedgerTx) => Promise<T>): Promise<T>;
  customersOfProfile(profileId: string): Promise<CustomerRecord[]>;
  commissionsOf(referralIds: readonly string[]): Promise<CommissionRecord[]>;
  /** The commission and whether its referral is a pack customer (only those are moved by this feature). */
  findCommission(id: string): Promise<{ commission: CommissionRecord; pack_customer: boolean } | null>;
  /** Conditional: only when payment_status is still `from`; null when another writer moved it first. */
  setStatus(id: string, from: CommissionStatus, to: CommissionStatus, at: Date): Promise<CommissionRecord | null>;
}

interface CustomerSqlRow { referral_id: string; profile_id: string; customer_name: string; contact_email: string; created_at: Date; metadata: Record<string, unknown> | null }

const CUSTOMER_SELECT = `SELECT r.id::text AS referral_id, r.profile_id::text AS profile_id, r.company_name AS customer_name,
  r.contact_email, r.created_at, e.metadata
FROM alumni_referrals r JOIN referral_activity_events e ON e.referral_id = r.id
  AND e.event_type = '${TERMS_EVENT}' AND e.metadata->>'kind' = '${CUSTOMER_KIND}'`;
export const FIND_CUSTOMER_SQL = `${CUSTOMER_SELECT} WHERE LOWER(r.contact_email) = :email AND e.metadata->>'pack_slug' = :pack ORDER BY r.created_at LIMIT 1`;
export const PROFILE_CUSTOMERS_SQL = `${CUSTOMER_SELECT} WHERE r.profile_id = CAST(:profileId AS uuid) ORDER BY r.created_at`;

function customerOf(r: CustomerSqlRow): CustomerRecord {
  const m = r.metadata ?? {};
  return {
    referral_id: r.referral_id, profile_id: r.profile_id, customer_name: r.customer_name, contact_email: r.contact_email,
    created_at: new Date(r.created_at), source_id: String(m.source_id ?? ''), source_slug: String(m.source_slug ?? ''),
    pack_slug: String(m.pack_slug ?? ''), monthly_fee_cents: Number(m.monthly_fee_cents ?? 0),
  };
}

function commissionOf(m: ReferralCommission): CommissionRecord {
  return {
    id: String(m.id), referral_id: String(m.referral_id), profile_id: String(m.profile_id),
    amount_cents: dollarsToCents(m.commission_amount), monthly_fee_cents: dollarsToCents(m.deal_value),
    payment_status: m.payment_status, approved_at: m.approved_at ?? null, paid_at: m.paid_at ?? null, created_at: m.created_at,
  };
}

async function selectCustomers(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<CustomerRecord[]> {
  const rows = await sequelize.query<CustomerSqlRow>(sql, { replacements, type: QueryTypes.SELECT, transaction });
  return rows.map(customerOf);
}

async function commissions(referralIds: readonly string[], transaction?: Transaction): Promise<CommissionRecord[]> {
  if (referralIds.length === 0) return [];
  const rows = await ReferralCommission.findAll({
    where: { referral_id: { [Op.in]: [...referralIds] } }, order: [['created_at', 'ASC'], ['id', 'ASC']], transaction,
  });
  return rows.map(commissionOf);
}

function txStore(transaction: Transaction): LedgerTx {
  return {
    async findCustomer(packSlug, email) {
      return (await selectCustomers(FIND_CUSTOMER_SQL, { pack: packSlug, email }, transaction))[0] ?? null;
    },
    async createCustomer(c) {
      const r = await AlumniReferral.create({
        profile_id: c.profile_id, company_name: c.customer_name, contact_name: c.contact_name, contact_email: c.contact_email,
        referral_type: 'introduced', status: 'enrolled',
      }, { transaction });
      await ReferralActivityEvent.create({
        referral_id: r.id, event_type: TERMS_EVENT,
        metadata: { kind: CUSTOMER_KIND, source_id: c.source_id, source_slug: c.source_slug, pack_slug: c.pack_slug,
          monthly_fee_cents: c.monthly_fee_cents, commission_rate_pct: COMMISSION_RATE_PCT, max_months: MAX_COMMISSION_MONTHS },
      }, { transaction });
      const { contact_name: _n, ...rest } = c;
      return { ...rest, referral_id: String(r.id), created_at: r.created_at };
    },
    commissionsOf: (ids) => commissions(ids, transaction),
    async addCommission(c) {
      const m = await ReferralCommission.create({
        referral_id: c.referral_id, profile_id: c.profile_id, deal_value: Number(centsToDollars(c.monthly_fee_cents)),
        commission_amount: Number(centsToDollars(c.amount_cents)), payment_status: 'pending',
      }, { transaction });
      return commissionOf(m);
    },
  };
}

export const sequelizeLedgerStore: LedgerStore = {
  async withLock(key, fn) {
    return sequelize.transaction(async (transaction) => {
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key }, transaction });
      return fn(txStore(transaction));
    });
  },
  customersOfProfile: (profileId) => selectCustomers(PROFILE_CUSTOMERS_SQL, { profileId }),
  commissionsOf: (ids) => commissions(ids),
  async findCommission(id) {
    const m = await ReferralCommission.findByPk(id);
    if (!m) return null;
    const [terms] = await sequelize.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM referral_activity_events WHERE referral_id = CAST(:rid AS uuid) AND event_type = '${TERMS_EVENT}' AND metadata->>'kind' = '${CUSTOMER_KIND}'`,
      { replacements: { rid: String(m.referral_id) }, type: QueryTypes.SELECT },
    );
    return { commission: commissionOf(m), pack_customer: Number(terms?.n ?? 0) > 0 };
  },
  async setStatus(id, from, to, at) {
    const stamp = to === 'approved' ? { approved_at: at } : { paid_at: at };
    const [, rows] = await ReferralCommission.update({ payment_status: to, ...stamp }, { where: { id, payment_status: from }, returning: true });
    return rows[0] ? commissionOf(rows[0]) : null;
  },
};
