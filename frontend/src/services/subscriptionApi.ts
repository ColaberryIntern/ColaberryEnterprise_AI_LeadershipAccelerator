import portalApi from '../utils/portalApi';

// Student self-serve subscription. Two plans; V1 checkout is a PaySimple hosted
// one-time payment that activates the plan + converts an Explorer to a member.

export type PlanId = 'annual' | 'monthly';

export interface PlanConfig {
  id: PlanId;
  label: string;
  price: number;
  amount_cents: number;
  cadence: 'year' | 'month';
  per_month: number;
  period_days: number;
  blurb: string;
}

export interface SubscriptionState {
  plan: PlanId;
  status: string;
  amount_cents: number;
  started_at: string | null;
  current_period_end: string | null;
  canceled: boolean;
  cancel_reason: string | null;
  access_until: string | null;
  next_payment: { date: string; in_days: number } | null;
}

export interface SubscriptionView {
  plans: PlanConfig[];
  needs_subscription: boolean;
  /** The class this payment counts toward — billing is anchored to its start
   *  date, so paying early never shortens the first period. */
  class_start: { cohort_id: string; cohort_name: string; start_date: string; is_future: boolean } | null;
  /** Unspent account credit (e.g. the $50 Open House deposit) applied to the
   *  next payment. 0 when none. */
  available_credit_cents: number;
  /** Credit usable on each plan id. Lower than the total for the monthly plan
   *  when a credit is annual-only (the Open House scholarship). Older servers
   *  omit it, in which case the total applies to every plan. */
  credit_cents_by_plan?: Record<string, number>;
  /** True when the annual credit is the 2026 alumni discount (50% off the
   *  annual plan through Dec 31). Older servers omit it. */
  has_alumni_credit?: boolean;
  /** Dec 2026 transition offer ($105 contract release + $894 year = $999) is open to
   *  this member. Older servers omit it. */
  transition_offer_eligible?: boolean;
  /** One-time cents a plain annual checkout adds (the $105 release), when it applies. */
  annual_surcharge_cents?: number;
  subscription: SubscriptionState | null;
}

export async function fetchSubscription(): Promise<SubscriptionView> {
  const { data } = await portalApi.get<SubscriptionView>('/api/portal/subscription');
  return data;
}

/** The only offer code the server knows: the Dec 2026 platform transition offer. */
export type CheckoutOffer = 'transition';

export async function startSubscriptionCheckout(plan: PlanId, offer?: CheckoutOffer): Promise<{ payment_link: string; plan: PlanId; amount: number; full_amount?: number; applied_credit?: number; surcharge?: number }> {
  const { data } = await portalApi.post('/api/portal/subscription/checkout', offer ? { plan, offer } : { plan });
  return data;
}

export async function cancelSubscription(reason: string): Promise<{ ok: boolean; access_until: string | null }> {
  const { data } = await portalApi.post('/api/portal/subscription/cancel', { reason });
  return data;
}

/** Called when the user returns from checkout — reports current status (and, on
 *  dev, activates the recent pending sub). The Settings page polls this. */
export async function confirmSubscriptionCheckout(): Promise<{ activated: boolean; view: SubscriptionView }> {
  const { data } = await portalApi.post('/api/portal/subscription/confirm');
  return data;
}
