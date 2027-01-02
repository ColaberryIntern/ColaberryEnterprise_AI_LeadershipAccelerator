import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { CUSTOMER_KIND, TERMS_EVENT } from '../solutionPacks/partners/partnerLedgerKinds';

/**
 * SP2.3: the reads behind the card performance "By pack" and "By partner" sections. Called by cardPerformanceStore
 * inside its ONE read-only transaction (same statement timeout, same no-retry rule). Parameterized SQL only.
 *
 * - PACKS_SQL: every Solution Pack (draft and live); the shaping decides which rows show.
 * - PARTNERS_SQL / COMMISSIONS_SQL run ONLY when some source carries a partner (referral_profile_id). That keeps the
 *   report working on a database where the referral tables do not exist yet (the integration tier), and costs
 *   nothing when no partner source exists.
 *
 * Commission is read from the ledger the partner builder writes (referral_commissions: profile_id, commission_amount
 * in dollars, payment_status). It is a balance, not a window figure: every row ever recorded for the partner counts.
 * A row is credited to a partner SOURCE by COMMISSIONS_SQL.source_id: first the code the ledger recorded the customer
 * on (the 'solution_pack_customer' terms event's metadata.source_id, partnerLedgerStore), then the source its
 * referral's lead first visited on; otherwise cardPerformancePacks credits it to the partner's first source by slug, so a
 * partner's total is never split twice or lost.
 */
export interface PackFact { id: string; slug: string; industry: string; status: string }
export interface PartnerFact { profile_id: string; name: string }
/** referral_id: the partner's customer (alumni_referrals row); several billed months of one customer share it. */
export interface CommissionFact { profile_id: string; referral_id: string | null; amount_cents: number; payment_status: string; source_id: string | null }

export const PACKS_SQL = `SELECT id::text AS id, slug, industry, status FROM solution_packs ORDER BY (status = 'live') DESC, slug`;

export const PARTNERS_SQL = `SELECT p.id::text AS profile_id, p.alumni_name AS name FROM alumni_referral_profiles p WHERE p.id::text IN (:profileIds)`;

export const COMMISSIONS_SQL = `SELECT c.profile_id::text AS profile_id, c.referral_id::text AS referral_id, ROUND(COALESCE(c.commission_amount, 0) * 100)::int AS amount_cents,
  c.payment_status::text AS payment_status,
  COALESCE(
    (SELECT e.metadata->>'source_id' FROM referral_activity_events e
      WHERE e.referral_id = c.referral_id AND e.event_type = '${TERMS_EVENT}'
        AND e.metadata->>'kind' = '${CUSTOMER_KIND}' AND e.metadata->>'source_id' IN (:sourceIds)
      ORDER BY e.event_timestamp LIMIT 1),
    (SELECT s.field_lead_source_id::text FROM connect_sessions s
      WHERE r.lead_id IS NOT NULL AND s.lead_id = r.lead_id AND s.field_lead_source_id::text IN (:sourceIds)
      ORDER BY s.created_at LIMIT 1)) AS source_id
FROM referral_commissions c LEFT JOIN alumni_referrals r ON r.id = c.referral_id
WHERE c.profile_id::text IN (:profileIds)
ORDER BY c.created_at`;

export interface PackFacts { packs: PackFact[]; partners: PartnerFact[]; commissions: CommissionFact[] }

async function select<T extends object>(sql: string, replacements: Record<string, unknown>, t: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
}

/** The partner ids and their source ids, from the sources already read (unscoped, so attribution never depends on scope). */
export function partnerKeys(sources: ReadonlyArray<{ id: string; partner_profile_id: string | null }>): { profileIds: string[]; sourceIds: string[] } | null {
  const mine = sources.filter((s) => s.partner_profile_id);
  if (mine.length === 0) return null;
  return { profileIds: [...new Set(mine.map((s) => s.partner_profile_id as string))], sourceIds: mine.map((s) => s.id) };
}

export async function loadPackFacts(sources: ReadonlyArray<{ id: string; partner_profile_id: string | null }>, t: Transaction): Promise<PackFacts> {
  const packs = await select<PackFact>(PACKS_SQL, {}, t);
  const keys = partnerKeys(sources);
  if (!keys) return { packs, partners: [], commissions: [] };
  const partners = await select<PartnerFact>(PARTNERS_SQL, { profileIds: keys.profileIds }, t);
  const commissions = (await select<CommissionFact>(COMMISSIONS_SQL, keys, t)).map((c) => ({ ...c, amount_cents: Number(c.amount_cents ?? 0) }));
  return { packs, partners, commissions };
}
