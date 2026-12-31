import { z } from 'zod';

/**
 * Referral partners on Solution Packs (SP2.2): the rules, with no I/O, so they are tested directly.
 *
 * A partner is an existing alumni referral profile (alumni_referral_profiles). Each partner gets one personal code per
 * pack: a field_lead_sources row, kind 'standing', solution_pack_id = the pack, referral_profile_id = the profile, slug
 * partner-<packSlug>-<first 8 chars of the profile id>. Its link is the flyer URL, /solutions/<slug>?s=<code>.
 *
 * Commission: 10% of the customer's monthly fee, for each of the first 12 months the customer pays. It is recorded as
 * data (pending), never paid by code: Ali approves each month, then marks it paid, in admin. Money is integer cents
 * in every API; the legacy referral_commissions columns hold dollars (DECIMAL(10,2)), converted at the store edge.
 */
export const COMMISSION_RATE_PCT = 10;
export const MAX_COMMISSION_MONTHS = 12;
/** The largest monthly fee accepted ($100,000.00): a typo guard, not a business limit. */
export const MAX_MONTHLY_FEE_CENTS = 10_000_000;

export const PROFILE_ID = z.string().uuid();

export class PartnerError extends Error {
  constructor(
    readonly errorClass: 'ValidationError' | 'NotFound' | 'Conflict' | 'NotPackCommission' | 'InvalidTransition',
    message: string,
  ) {
    super(message);
    this.name = errorClass;
  }
}

/** partner-<packSlug>-<profile8>. One per (partner, pack): the slug is the idempotency key. */
export function partnerSlug(packSlug: string, profileId: string): string {
  return `partner-${packSlug}-${profileId.replace(/-/g, '').slice(0, 8).toLowerCase()}`;
}

/** "<partner name> (<pack industry label>)", capped to the source name column (200). */
export function partnerSourceName(partnerName: string, industry: string): string {
  const suffix = ` (${industry.trim()})`;
  return `${partnerName.trim().slice(0, Math.max(1, 200 - suffix.length))}${suffix}`.slice(0, 200);
}

/** One month's commission in cents: 10% of the monthly fee, rounded half up to the cent. */
export function monthlyCommissionCents(monthlyFeeCents: number): number {
  if (!Number.isInteger(monthlyFeeCents) || monthlyFeeCents <= 0) throw new PartnerError('ValidationError', 'monthly fee must be a positive whole number of cents');
  return Math.round((monthlyFeeCents * COMMISSION_RATE_PCT) / 100);
}

/** How many commission months to add so the ledger covers `monthsBilled` (capped at 12). Never negative: no deletes. */
export function monthsToAdd(monthsBilled: number, monthsRecorded: number): number {
  return Math.max(0, Math.min(monthsBilled, MAX_COMMISSION_MONTHS) - monthsRecorded);
}

/** Cents to the legacy DECIMAL(10,2) dollar string, and back, without float drift. */
export function centsToDollars(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
export function dollarsToCents(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '0'));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** Record a customer for a partner source. Email lowercased: it is half the idempotency key (with the pack). */
export const CUSTOMER_INPUT = z.object({
  source_id: z.string().uuid(),
  customer_name: z.string().trim().min(1).max(200),
  contact_name: z.string().trim().min(1).max(200).optional(),
  contact_email: z.string().trim().toLowerCase().email().max(255),
  monthly_fee_cents: z.number().int().positive().max(MAX_MONTHLY_FEE_CENTS),
  /** Monthly payments the customer has made so far; commission covers up to the first 12. */
  months_billed: z.number().int().min(1).max(120),
}).strict();
export type CustomerInput = z.infer<typeof CUSTOMER_INPUT>;

export const COMMISSION_STATUSES = ['pending', 'approved', 'paid'] as const;
export type CommissionStatus = typeof COMMISSION_STATUSES[number];

/** The only moves: pending to approved (Ali approves), approved to paid (Ali marks it paid). Repeats are no-ops. */
export function nextStatus(current: string, action: 'approve' | 'paid'): { to: CommissionStatus; changed: boolean } {
  if (action === 'approve') {
    if (current === 'pending') return { to: 'approved', changed: true };
    if (current === 'approved') return { to: 'approved', changed: false };
  } else {
    if (current === 'approved') return { to: 'paid', changed: true };
    if (current === 'paid') return { to: 'paid', changed: false };
  }
  throw new PartnerError('InvalidTransition', action === 'approve' ? `a ${current} commission cannot be approved` : `a ${current} commission must be approved before it is paid`);
}
