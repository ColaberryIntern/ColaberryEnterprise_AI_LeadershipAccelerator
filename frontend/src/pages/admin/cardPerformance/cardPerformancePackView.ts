/**
 * SP2.3: live report -> the "By pack" and "By partner" lines, and the pack/partner labels on the sources table. Pure.
 * Missing money reads as words, never as $0: no revenue is "No revenue data yet", no commission is "None recorded".
 */
import type { CardPerformance, SourceRow } from '../../../services/cardPerformanceApi';
import { money, moneyExact } from './cardPerformanceFormat';
import type { PackLine, PartnerLine } from './cardPerformanceViewTypes';

export const NO_REVENUE = 'No revenue data yet';
export const NO_COMMISSION = 'None recorded';
export const COMMISSION_NOTE_FALLBACK = 'Commission owed is every unpaid commission recorded for a partner, all time. Nothing is paid automatically.';

export interface PackLabels { packOf: (s: Pick<SourceRow, 'pack_slug'>) => string; partnerOf: (s: Pick<SourceRow, 'partner_profile_id'>) => string }

/** The industry label for a source's pack and the partner's name, from the report's own pack and partner rows. */
export function packLabels(r: CardPerformance): PackLabels {
  const industry = new Map((r.packs ?? []).map((p) => [p.pack_slug, p.industry]));
  const partner = new Map((r.partners ?? []).map((p) => [p.profile_id, p.name]));
  return {
    packOf: (s) => (s.pack_slug ? industry.get(s.pack_slug) ?? s.pack_slug : ''),
    partnerOf: (s) => (s.partner_profile_id ? partner.get(s.partner_profile_id) ?? 'Partner' : ''),
  };
}

export function packLines(r: CardPerformance): PackLine[] {
  return (r.packs ?? []).map((p) => ({
    key: p.pack_slug, industry: p.industry, sources: p.sources, visits: p.visits, demos: p.demos_tried, contacts: p.contacts,
    leads: p.leads, customers: p.customers, revenue: money(p.revenue_cents) ?? NO_REVENUE,
  }));
}

export function partnerLines(r: CardPerformance): PartnerLine[] {
  const industry = new Map((r.packs ?? []).map((p) => [p.pack_slug, p.industry]));
  return (r.partners ?? []).map((p) => ({
    key: p.source_slug, name: p.name, pack: industry.get(p.pack_slug) ?? p.pack_slug, visits: p.visits, demos: p.demos_tried,
    contacts: p.contacts, leads: p.leads, customers: p.customers,
    // Commission is money owed to a person: shown to the cent, not rounded to the dollar.
    commission: p.commission_owed_cents === null ? NO_COMMISSION : moneyExact(p.commission_owed_cents / 100),
  }));
}
