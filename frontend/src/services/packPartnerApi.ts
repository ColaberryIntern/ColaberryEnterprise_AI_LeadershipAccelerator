import api from '../utils/api';
import alumniApi from '../utils/alumniApi';

/**
 * Solution Pack referral partners (SP2.2). Admin: /api/admin/connect/partners (codes, QR, customers, commission
 * approve / paid). Partner self view: /api/referrals/solution-packs (alumni token). Shapes mirror
 * backend/src/services/solutionPacks/partners/partnerContracts.ts. Money is integer cents everywhere.
 */
export interface PartnerListRow { id: string; name: string; email: string; status: string; codes: number }
export interface PartnerLink {
  source_id: string; source_slug: string; code: string; name: string; pack_slug: string; industry: string; pack_status: string;
  url: string; qr_svg_data_uri: string; qr_png_data_uri: string;
  visits: number; demos_tried: number; leads: number; customers: number; commission_owed_cents: number; commission_paid_cents: number;
}
export interface PartnerCustomer {
  referral_id: string; customer_name: string; contact_email: string | null; pack_slug: string; source_slug: string;
  monthly_fee_cents: number; months_recorded: number;
}
export interface PartnerCommission {
  id: string; referral_id: string; month: number; customer_name: string; pack_slug: string; amount_cents: number;
  payment_status: string; approved_at: string | null; paid_at: string | null;
}
export interface PartnerDetail {
  partner: { id: string; name: string; email: string | null; status: string };
  links: PartnerLink[];
  customers: PartnerCustomer[];
  commissions: PartnerCommission[];
  totals: { pending_cents: number; approved_cents: number; paid_cents: number; owed_cents: number };
}
export interface CustomerBody {
  source_id: string; customer_name: string; contact_name?: string; contact_email: string; monthly_fee_cents: number; months_billed: number;
}

const ADMIN = '/api/admin/connect/partners';

export const listPartners = async (q: string): Promise<PartnerListRow[]> =>
  (await api.get<{ partners: PartnerListRow[] }>(ADMIN, { params: q ? { q } : {}, quiet: true })).data.partners;
export const getPartner = async (id: string): Promise<PartnerDetail> =>
  (await api.get<PartnerDetail>(`${ADMIN}/${encodeURIComponent(id)}`, { quiet: true })).data;
export const createPartnerCode = async (id: string, packSlug: string): Promise<{ created: boolean }> =>
  (await api.post(`${ADMIN}/${encodeURIComponent(id)}/sources`, { pack_slug: packSlug }, { quiet: true })).data;
export const recordPartnerCustomer = async (body: CustomerBody): Promise<{ created: boolean; added: number; months_recorded: number }> =>
  (await api.post(`${ADMIN}/customers`, body, { quiet: true })).data;
export const moveCommission = async (id: string, action: 'approve' | 'paid'): Promise<{ changed: boolean }> =>
  (await api.post(`${ADMIN}/commissions/${encodeURIComponent(id)}/${action}`, {}, { quiet: true })).data;

/** The signed-in partner's own links (alumni token). */
export const getMyPackLinks = async (): Promise<PartnerDetail> => (await alumniApi.get<PartnerDetail>('/api/referrals/solution-packs')).data;

/** $1,234.56 from cents. */
export function money(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Dollars typed by a person ("499", "499.00", "$1,299.5") to whole cents, or null when it is not a positive amount. */
export function dollarsToCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return cents > 0 ? cents : null;
}
