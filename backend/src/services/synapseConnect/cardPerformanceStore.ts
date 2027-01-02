import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database';
import { loadPackFacts, type CommissionFact, type PackFact, type PartnerFact } from './cardPerformancePackStore';

/**
 * The reads behind the card performance page, plus the one write it owns (a source's cost). Parameterized SQL only.
 *
 * Every read runs in ONE read-only transaction with `SET LOCAL statement_timeout` (the readOnlyReads pattern), so a
 * slow plan ends as an error the route logs and answers 500, never a hang, and a later edit that adds a write here
 * fails loudly (SQLSTATE 25006). No retry: the page asks again on the next load.
 *
 * Exclusions happen at the source: sessions with is_internal or is_scanner (an email link scanner or bot,
 * connectScanner.ts) are never read as facts (only counted), so no shaping bug can leak our own visits or a scanner's
 * into a live number. Internal-domain contacts are read with their domain and filtered by
 * cardPerformanceShape (isInternalDomain), which also counts them.
 *
 * Windows are whole Central days. The current window runs from midnight Central `days - 1` days ago through now; the
 * facts read go back one more window of the same length so the report can show change against the previous window.
 *
 * SCOPE: `CardScope` is the ONE place a report is narrowed. Today it carries an optional source; a later sales-team
 * change adds the card owner here (and to SCOPE_SESSIONS / SCOPE_CONTACTS) without touching the shaping.
 */
export const READ_TIMEOUT_MS = 5000;

export interface CardScope {
  /** One field_lead_sources id, or null for every source. */
  sourceId: string | null;
}
export const ALL_SOURCES: CardScope = { sourceId: null };

export interface SessionFact {
  id: string;
  source_id: string;
  created_at: string;
  /** Central calendar day, YYYY-MM-DD. */
  day: string;
  visit_count: number;
  lead_id: number | null;
  enrollment_id: string | null;
  signed_up: boolean;
  answered: boolean;
  selected_key: string | null;
  profile_industry: string | null;
  opportunity_keys: string[];
}
export interface EventFact { session_id: string; name: string; target: string | null }
export interface ContactFact {
  id: string; name: string | null; title: string | null; company: string | null; domain: string | null; status: string;
  lead_id: number | null; interests: unknown; capture_method: string; source_id: string; industry_id: string | null;
  created_at: string; day: string; page_sent: boolean; page_first_opened_at: string | null; card_opportunity_keys: string[];
}
export interface SourceFact {
  id: string; slug: string; name: string; kind: string; cost_cents: number | null;
  city: string | null; starts_on: string | null; ends_on: string | null;
  /** SP2.3: the pack this code lands on (id and slug), and the referral partner it belongs to; null when neither. */
  solution_pack_id: string | null; pack_slug: string | null; partner_profile_id: string | null;
}
/** One paid enrollment tied to a lead we know (see CUSTOMER_SQL). checkout_cents is null when no app checkout amount is recorded. */
export interface CustomerFact { enrollment_id: string; lead_id: number | null; checkout_cents: number | null }

export interface RawCardReport {
  /** previous_from <= day < from is the previous window; from <= day <= today the current one. */
  window: { previous_from: string; from: string; today: string };
  sessions: SessionFact[];
  events: EventFact[];
  contacts: ContactFact[];
  sources: SourceFact[];
  customers: CustomerFact[];
  /** SP2.3 (cardPerformancePackStore.ts): every Solution Pack, the partners behind partner sources, their commission rows. */
  packs: PackFact[];
  partners: PartnerFact[];
  commissions: CommissionFact[];
  /** Internal sessions in the CURRENT window. */
  internalSessions: number;
  /** Scanner sessions in the CURRENT window that are not also internal (each excluded session is counted once). */
  scannerSessions: number;
}

export interface CardPerformanceStore {
  load(days: number, scope: CardScope): Promise<RawCardReport>;
  /** Set a source's cost; false when the source does not exist. Same value twice is the same end state. */
  setSourceCost(sourceId: string, costCents: number): Promise<boolean>;
  /** The id of the source with this slug, or null (validates the page's ?source= filter). */
  sourceIdForSlug(slug: string): Promise<string | null>;
}

const CENTRAL = 'America/Chicago';
const DAY0 = `date_trunc('day', NOW() AT TIME ZONE '${CENTRAL}')`;
export const WINDOW_SQL = `SELECT
  ((${DAY0} - make_interval(days => :back)) AT TIME ZONE '${CENTRAL}') AS since,
  ((${DAY0} - make_interval(days => :back + :days)) AT TIME ZONE '${CENTRAL}') AS previous_since,
  to_char(${DAY0} - make_interval(days => :back), 'YYYY-MM-DD') AS from_day,
  to_char(${DAY0} - make_interval(days => :back + :days), 'YYYY-MM-DD') AS previous_from_day,
  to_char(NOW() AT TIME ZONE '${CENTRAL}', 'YYYY-MM-DD') AS today`;

const KEYS_OF = (col: string): string => `COALESCE((SELECT array_agg(o->>'key') FROM jsonb_array_elements(
    CASE WHEN jsonb_typeof(${col}) = 'array' THEN ${col} ELSE '[]'::jsonb END) o WHERE o->>'key' IS NOT NULL), '{}')`;

/** The scope, applied identically to every session and contact read. */
const SCOPE_SESSIONS = `(CAST(:sourceId AS uuid) IS NULL OR s.field_lead_source_id = CAST(:sourceId AS uuid))`;
const SCOPE_CONTACTS = `(CAST(:sourceId AS uuid) IS NULL OR c.field_lead_source_id = CAST(:sourceId AS uuid))`;

export const SESSIONS_SQL = `SELECT s.id::text AS id, s.field_lead_source_id::text AS source_id, s.created_at,
  to_char(s.created_at AT TIME ZONE '${CENTRAL}', 'YYYY-MM-DD') AS day, s.visit_count, s.lead_id, s.enrollment_id::text AS enrollment_id,
  (s.signup_email IS NOT NULL) AS signed_up, (s.answer_text IS NOT NULL) AS answered, s.selected_key,
  CASE WHEN jsonb_typeof(s.profile) = 'object' THEN s.profile->>'industry_id' END AS profile_industry,
  ${KEYS_OF('s.opportunities')} AS opportunity_keys
FROM connect_sessions s
WHERE s.created_at >= :since AND s.is_internal = false AND s.is_scanner = false AND ${SCOPE_SESSIONS}
ORDER BY s.created_at DESC`;

export const EVENTS_SQL = `SELECT e.session_id::text AS session_id, e.name, e.target
FROM connect_events e JOIN connect_sessions s ON s.id = e.session_id
WHERE s.created_at >= :since AND s.is_internal = false AND s.is_scanner = false AND ${SCOPE_SESSIONS}
ORDER BY e.session_id, e.seq`;

export const INTERNAL_COUNT_SQL = `SELECT COUNT(*)::int AS n FROM connect_sessions s WHERE s.created_at >= :since AND s.is_internal = true AND ${SCOPE_SESSIONS}`;

export const SCANNER_COUNT_SQL = `SELECT COUNT(*)::int AS n FROM connect_sessions s
WHERE s.created_at >= :since AND s.is_scanner = true AND s.is_internal = false AND ${SCOPE_SESSIONS}`;

export const CONTACTS_SQL = `SELECT c.id::text AS id, c.name, c.title, c.company, lower(split_part(c.email, '@', 2)) AS domain, c.status,
  c.lead_id, c.interests, c.capture_method, c.field_lead_source_id::text AS source_id, c.industry_id, c.created_at,
  to_char(c.created_at AT TIME ZONE '${CENTRAL}', 'YYYY-MM-DD') AS day,
  (k.sent_at IS NOT NULL) AS page_sent, k.first_opened_at AS page_first_opened_at, ${KEYS_OF('k.opportunities')} AS card_opportunity_keys
FROM connect_contacts c LEFT JOIN connect_cards k ON k.contact_id = c.id
WHERE c.created_at >= :since AND ${SCOPE_CONTACTS}
ORDER BY c.created_at DESC`;

/**
 * referral_profile_id is read through to_jsonb(f) rather than as a bare column: the partner builder adds that column
 * (ALTER ... ADD COLUMN IF NOT EXISTS), and reading it this way keeps the report working on a database the ALTER has
 * not reached yet (it reads null) instead of failing every load with "column does not exist".
 */
export const SOURCES_SQL = `SELECT f.id::text AS id, f.slug, f.name, f.kind, f.cost_cents, f.city,
  to_char(f.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(f.ends_on, 'YYYY-MM-DD') AS ends_on,
  f.solution_pack_id::text AS solution_pack_id, p.slug AS pack_slug,
  NULLIF(to_jsonb(f)->>'referral_profile_id', '') AS partner_profile_id
FROM field_lead_sources f LEFT JOIN solution_packs p ON p.id = f.solution_pack_id
ORDER BY f.is_default DESC, f.created_at`;

/** Slug to id for the page's ?source= filter; null when no source has that slug. */
export const SOURCE_BY_SLUG_SQL = `SELECT id::text AS id FROM field_lead_sources WHERE slug = :slug`;

/**
 * CUSTOMER definition (Ali 2026-12-30, "existing data only"): a lead is a customer when an enrollment tied to it,
 * by enrollments.lead_id (R18, stamped at insert) or by the card visit's own enrollment_id (SC8.3 signup claim), carries
 * an APP-ORIGINATED payment marker: either the enrollment is paid with a paysimple_payment_id our checkout recorded
 * (markEnrollmentPaid), or a subscriptions row for it carries a paysimple_payment_id (activateByRef). Test-mode
 * enrollments never count. An account signup alone is not a customer: a signup costs nothing.
 *
 * REVENUE: enrollments.amount_paid of those enrollments, only when the app recorded the checkout (paid +
 * paysimple_payment_id); paymentSyncService keeps that amount in step with PaySimple. Monthly renewals on a
 * subscription are not itemized per payment anywhere in the app, so they are NOT added: the figure is recorded app
 * checkout revenue, a floor, and the page says so. No amount recorded = null, never a guessed price.
 */
export const CUSTOMER_SQL = `SELECT e.id::text AS enrollment_id, e.lead_id,
  CASE WHEN e.payment_status::text = 'paid' AND e.paysimple_payment_id IS NOT NULL AND e.amount_paid IS NOT NULL
       THEN ROUND(e.amount_paid * 100)::int END AS checkout_cents
FROM enrollments e
WHERE (e.lead_id IN (:leadIds) OR e.id::text IN (:enrollmentIds))
  AND COALESCE(e.payment_mode::text, 'live') <> 'test'
  AND ((e.payment_status::text = 'paid' AND e.paysimple_payment_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM subscriptions sub WHERE sub.enrollment_id = e.id AND sub.paysimple_payment_id IS NOT NULL))`;

export const SET_COST_SQL = `UPDATE field_lead_sources SET cost_cents = :cost, updated_at = NOW() WHERE id = :id RETURNING id`;

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

async function select<T extends object>(sql: string, replacements: Record<string, unknown>, t?: Transaction): Promise<T[]> {
  return sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
}

/** The ids the customer query needs, never empty (an empty IN list is a syntax error); the sentinels match nothing. */
function customerKeys(sessions: SessionFact[], contacts: ContactFact[]): { leadIds: number[]; enrollmentIds: string[] } | null {
  const leadIds = [...new Set([...sessions.map((s) => s.lead_id), ...contacts.map((c) => c.lead_id)].filter((x): x is number => x !== null))];
  const enrollmentIds = [...new Set(sessions.filter((s) => s.lead_id !== null && s.enrollment_id).map((s) => s.enrollment_id as string))];
  if (leadIds.length === 0 && enrollmentIds.length === 0) return null;
  return { leadIds: leadIds.length ? leadIds : [-1], enrollmentIds: enrollmentIds.length ? enrollmentIds : ['-'] };
}

export const sequelizeCardPerformanceStore: CardPerformanceStore = {
  async load(days, scope) {
    const back = Math.max(0, Math.floor(days) - 1);
    const sourceId = scope.sourceId;
    return sequelize.transaction(async (t) => {
      await sequelize.query('SET TRANSACTION READ ONLY', { transaction: t });
      await sequelize.query(`SET LOCAL statement_timeout = ${READ_TIMEOUT_MS}`, { transaction: t });
      const [w] = await select<{ since: Date; previous_since: Date; from_day: string; previous_from_day: string; today: string }>(WINDOW_SQL, { back, days: Math.floor(days) }, t);
      const factsSince = { since: w.previous_since, sourceId };
      const sessions = (await select<SessionFact>(SESSIONS_SQL, factsSince, t)).map((s) => ({
        ...s, created_at: iso(s.created_at), visit_count: Number(s.visit_count ?? 1), lead_id: num(s.lead_id), opportunity_keys: s.opportunity_keys ?? [],
      }));
      const events = await select<EventFact>(EVENTS_SQL, factsSince, t);
      const contacts = (await select<ContactFact>(CONTACTS_SQL, factsSince, t)).map((c) => ({
        ...c, created_at: iso(c.created_at), lead_id: num(c.lead_id), page_first_opened_at: isoOrNull(c.page_first_opened_at),
        card_opportunity_keys: c.card_opportunity_keys ?? [],
      }));
      const sources = (await select<SourceFact>(SOURCES_SQL, {}, t)).map((s) => ({ ...s, cost_cents: num(s.cost_cents) }));
      const internal = await select<{ n: number }>(INTERNAL_COUNT_SQL, { since: w.since, sourceId }, t);
      const scanner = await select<{ n: number }>(SCANNER_COUNT_SQL, { since: w.since, sourceId }, t);
      const keys = customerKeys(sessions, contacts);
      const customers = keys
        ? (await select<CustomerFact>(CUSTOMER_SQL, keys, t)).map((c) => ({ ...c, lead_id: num(c.lead_id), checkout_cents: num(c.checkout_cents) }))
        : [];
      const packFacts = await loadPackFacts(sources, t);
      return {
        window: { previous_from: w.previous_from_day, from: w.from_day, today: w.today }, sessions, events, contacts, sources, customers, ...packFacts,
        internalSessions: Number(internal[0]?.n ?? 0),
        scannerSessions: Number(scanner[0]?.n ?? 0),
      };
    });
  },

  async setSourceCost(sourceId, costCents) {
    const rows = await select<{ id: string }>(SET_COST_SQL, { id: sourceId, cost: costCents });
    return rows.length === 1;
  },

  async sourceIdForSlug(slug) {
    const rows = await select<{ id: string }>(SOURCE_BY_SLUG_SQL, { slug });
    return rows[0]?.id ?? null;
  },
};
