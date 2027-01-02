import type { PackRow, PartnerRow } from './cardPerformanceTypes';
import type { ContactFact, SessionFact, SourceFact } from './cardPerformanceStore';
import type { CommissionFact, PackFact, PartnerFact } from './cardPerformancePackStore';
import { PACK_DEMO_STARTED, type LeadBook, type Taps } from './cardPerformanceShape';
import { sumKnown } from './cardPerformanceMath';

/**
 * SP2.3: the "By pack" and "By partner" rows of the card performance report. Pure (no I/O, no clock).
 *
 * Inputs are the SAME current-window facts the rest of the report uses, so the exclusions are identical: internal and
 * scanner sessions never reach here (cardPerformanceStore), internal-domain contacts are already dropped.
 *
 * A session REACHES a pack when it came in on one of the pack's sources (a flyer or partner code), or, on any other
 * source, when it opened the pack from the card (pack_option_open) or started its demo (pack_demo_started), each with
 * target = the pack slug. The funnel per pack or partner source:
 * - visits: visit_count of sessions on the pack's sources, plus 1 per other session that reached the pack;
 * - demos tried: reached sessions with a pack_demo_started for this pack;
 * - contacts: reached sessions with a pack_lead_shared for this pack, plus contacts captured on the pack's sources;
 * - leads: leads first touched on the pack's sources, plus the leads of sessions that shared details in this pack;
 * - customers / revenue: those leads that are customers (CUSTOMER_SQL), and their recorded checkout cents.
 * A partner source is the same funnel over that ONE source, with no card reach (partner traffic is its own code).
 */
export const PACK_OPTION_OPEN = 'pack_option_open';
export const PACK_LEAD_SHARED = 'pack_lead_shared';
/** Payment statuses that are no longer owed. Anything else recorded (pending, approved, ...) is owed. */
export const NOT_OWED: readonly string[] = ['paid', 'cancelled', 'canceled', 'rejected', 'void', 'voided'];

export interface PackInputs {
  sessions: readonly SessionFact[];
  contacts: readonly ContactFact[];
  taps: Taps;
  book: LeadBook;
  cust: ReadonlyMap<number, number | null>;
}

interface Funnel { visits: number; demos_tried: number; contacts: number; leads: number; customers: number; revenue_cents: number | null }

const tapped = (taps: Taps, sessionId: string, name: string, slug: string | null): boolean =>
  (taps.get(sessionId) ?? []).some((t) => t.name === name && (slug === null || t.target === slug));

/** The funnel over a set of sources; `slug` set = also count card sessions that reached that pack by its taps. */
export function funnelOver(sourceIds: ReadonlySet<string>, slug: string | null, x: PackInputs): Funnel {
  const own = (s: SessionFact): boolean => sourceIds.has(s.source_id);
  const reached = x.sessions.filter((s) => own(s) || (slug !== null && (tapped(x.taps, s.id, PACK_OPTION_OPEN, slug) || tapped(x.taps, s.id, PACK_DEMO_STARTED, slug))));
  const did = (s: SessionFact, name: string): boolean => tapped(x.taps, s.id, name, own(s) ? null : slug);
  const shared = reached.filter((s) => did(s, PACK_LEAD_SHARED));
  const leads = new Set<number>([...x.book.firstTouch].filter(([, t]) => sourceIds.has(t.source)).map(([l]) => l));
  for (const s of shared) if (s.lead_id !== null) leads.add(s.lead_id);
  const custLeads = [...leads].filter((l) => x.cust.has(l));
  return {
    visits: reached.reduce((a, s) => a + (own(s) ? s.visit_count : 1), 0),
    demos_tried: reached.filter((s) => did(s, PACK_DEMO_STARTED)).length,
    contacts: shared.length + x.contacts.filter((c) => sourceIds.has(c.source_id)).length,
    leads: leads.size,
    customers: custLeads.length,
    revenue_cents: custLeads.length ? sumKnown(custLeads.map((l) => x.cust.get(l) ?? null)) : null,
  };
}

const anyActivity = (f: Funnel): boolean => f.visits > 0 || f.demos_tried > 0 || f.contacts > 0 || f.leads > 0;

/**
 * One row per pack: live packs always (unless the report is scoped to one source), and any pack, draft included, with
 * a source in scope or activity in the window. Ordered by leads, then visits, then slug.
 */
export function packRows(packs: readonly PackFact[], scopedSources: readonly SourceFact[], x: PackInputs, scoped: boolean): PackRow[] {
  return packs.flatMap((p) => {
    const ids = new Set(scopedSources.filter((s) => s.solution_pack_id === p.id).map((s) => s.id));
    const f = funnelOver(ids, p.slug, x);
    const show = ids.size > 0 || anyActivity(f) || (!scoped && p.status === 'live');
    return show ? [{ pack_slug: p.slug, industry: p.industry, sources: ids.size, ...f }] : [];
  }).sort((a, b) => b.leads - a.leads || b.visits - a.visits || a.pack_slug.localeCompare(b.pack_slug));
}

/**
 * Which partner source each commission row is credited to: the source its referral's lead first visited on, when that
 * is one of the partner's own sources; otherwise the partner's first source by slug. Uses ALL sources (not the scope),
 * so a row's home never changes with the filter, and a partner's total is credited exactly once.
 */
export function commissionHomes(commissions: readonly CommissionFact[], allSources: readonly SourceFact[]): Map<string, number | null> {
  const owed = new Map<string, number | null>();
  for (const { c, home } of homed(commissions, allSources)) {
    const add = NOT_OWED.includes(String(c.payment_status).toLowerCase()) ? 0 : Math.max(0, c.amount_cents);
    owed.set(home.id, (owed.get(home.id) ?? 0) + add);
  }
  return owed;
}

/**
 * Partner-recorded customers per home source: DISTINCT referrals with a commission row credited there (one customer,
 * many billed months, counts once). A paid or cancelled month still marks a customer. Rows with no referral are skipped.
 */
export function ledgerCustomers(commissions: readonly CommissionFact[], allSources: readonly SourceFact[]): Map<string, number> {
  const seen = new Map<string, Set<string>>();
  for (const { c, home } of homed(commissions, allSources)) {
    if (!c.referral_id) continue;
    seen.set(home.id, (seen.get(home.id) ?? new Set<string>()).add(c.referral_id));
  }
  return new Map([...seen].map(([id, refs]) => [id, refs.size]));
}

/** Each commission row with its home source (see commissionHomes); rows whose partner has no source are dropped. */
function homed(commissions: readonly CommissionFact[], allSources: readonly SourceFact[]): { c: CommissionFact; home: SourceFact }[] {
  const byProfile = new Map<string, SourceFact[]>();
  for (const s of allSources) if (s.partner_profile_id) byProfile.set(s.partner_profile_id, [...(byProfile.get(s.partner_profile_id) ?? []), s]);
  return commissions.flatMap((c) => {
    const mine = (byProfile.get(c.profile_id) ?? []).slice().sort((a, b) => a.slug.localeCompare(b.slug));
    const home = mine.find((s) => s.id === c.source_id) ?? mine[0];
    return home ? [{ c, home }] : [];
  });
}

/** One row per partner source in scope that lands on a pack, ordered by leads, then visits, then name. */
export function partnerRows(scopedSources: readonly SourceFact[], allSources: readonly SourceFact[], partners: readonly PartnerFact[],
  commissions: readonly CommissionFact[], x: PackInputs): PartnerRow[] {
  const nameOf = new Map(partners.map((p) => [p.profile_id, p.name]));
  const owed = commissionHomes(commissions, allSources);
  const recorded = ledgerCustomers(commissions, allSources);
  return scopedSources.filter((s) => s.partner_profile_id && s.pack_slug).map((s) => {
    const f = funnelOver(new Set([s.id]), null, x);
    // A customer the partner ledger recorded has no lead, so the lead funnel misses it. Take the larger of the two
    // counts: a ledger customer who ALSO came in as a paying lead would be double counted by a sum.
    const customers = Math.max(f.customers, recorded.get(s.id) ?? 0);
    return {
      profile_id: s.partner_profile_id as string, name: nameOf.get(s.partner_profile_id as string) ?? s.name, pack_slug: s.pack_slug as string,
      source_slug: s.slug, visits: f.visits, demos_tried: f.demos_tried, contacts: f.contacts, leads: f.leads, customers,
      commission_owed_cents: owed.has(s.id) ? owed.get(s.id) ?? null : null,
    };
  }).sort((a, b) => b.leads - a.leads || b.visits - a.visits || a.name.localeCompare(b.name) || a.source_slug.localeCompare(b.source_slug));
}

export const COMMISSION_DEFINITION = 'Commission owed is every unpaid commission recorded for a partner (all time, not this window): 10% of the monthly fee for the first 12 months. Nothing is paid automatically; Ali approves and marks each one paid.';
