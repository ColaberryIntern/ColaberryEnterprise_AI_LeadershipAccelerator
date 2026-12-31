import { z } from 'zod';

/**
 * Response contracts for the partner APIs (SP2.2), checked at the route boundary with sendValidated (dev: fail loud;
 * production: log a ContractViolation and still answer). The frontend mirror is frontend/src/services/packPartnerApi.ts.
 */
const cents = z.number().int();
const isoOrNull = z.string().nullable();

export const LINK_VIEW = z.object({
  source_id: z.string(), source_slug: z.string(), code: z.string(), name: z.string(), pack_slug: z.string(), industry: z.string(),
  pack_status: z.string(), url: z.string().url(), qr_svg_data_uri: z.string().startsWith('data:image/svg+xml;base64,'),
  qr_png_data_uri: z.string().startsWith('data:image/png;base64,'), visits: z.number().int(), demos_tried: z.number().int(),
  leads: z.number().int(), customers: z.number().int(), commission_owed_cents: cents, commission_paid_cents: cents,
}).strict();

export const CUSTOMER_VIEW = z.object({
  referral_id: z.string(), customer_name: z.string(), contact_email: z.string().nullable(), pack_slug: z.string(), source_slug: z.string(),
  monthly_fee_cents: cents, months_recorded: z.number().int(),
}).strict();

export const COMMISSION_VIEW = z.object({
  id: z.string(), referral_id: z.string(), month: z.number().int().min(1).max(12), customer_name: z.string(), pack_slug: z.string(),
  amount_cents: cents, payment_status: z.string(), approved_at: isoOrNull, paid_at: isoOrNull,
}).strict();

export const PARTNER_DETAIL = z.object({
  partner: z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), status: z.string() }).strict(),
  links: z.array(LINK_VIEW),
  customers: z.array(CUSTOMER_VIEW),
  commissions: z.array(COMMISSION_VIEW),
  totals: z.object({ pending_cents: cents, approved_cents: cents, paid_cents: cents, owed_cents: cents }).strict(),
}).strict();

export const PARTNER_LIST = z.object({
  partners: z.array(z.object({ id: z.string(), name: z.string(), email: z.string(), status: z.string(), codes: z.number().int() }).strict()),
}).strict();

export const SOURCE_RESULT = z.object({
  source: z.object({ id: z.string(), slug: z.string(), code: z.string(), name: z.string(), url: z.string().url() }).strict(),
  created: z.boolean(),
}).strict();

const COMMISSION_PLAIN = z.object({
  id: z.string(), referral_id: z.string(), profile_id: z.string(), amount_cents: cents, monthly_fee_cents: cents,
  payment_status: z.string(), approved_at: isoOrNull, paid_at: isoOrNull, created_at: z.string(),
}).strict();
export type CommissionPlain = z.infer<typeof COMMISSION_PLAIN>;

export const RECORD_RESULT = z.object({
  customer: z.object({ referral_id: z.string(), pack_slug: z.string(), source_slug: z.string(), customer_name: z.string(), monthly_fee_cents: cents }).strict(),
  created: z.boolean(), added: z.number().int(), months_recorded: z.number().int(),
}).strict();

export const MOVE_RESULT = z.object({ commission: COMMISSION_PLAIN, changed: z.boolean() }).strict();

/** Self view: the partner's own links and totals, or an empty list when they have no pack codes yet. */
export const SELF_VIEW = PARTNER_DETAIL;
