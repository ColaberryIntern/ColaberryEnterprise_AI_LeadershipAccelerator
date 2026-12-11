/**
 * Read-only loaders for the renewal reminder run.
 *
 * Split out of renewalReminderService.ts (2026-12-10) to bring that file back
 * under the 500-line ceiling before new code was added to it. Nothing here
 * writes: these are the queries the run and the autopay notice read from, and
 * the service re-exports them so existing imports keep working.
 */
import { QueryTypes } from 'sequelize';
import { sequelize } from '../../config/database';
import type { PendingAnnualOfferRow, RenewalSubscriptionRow } from './renewalReminderSelection';

/** The credit staff grant when a monthly member is offered the annual year:
 *  their monthly payment counts toward it. Its presence is what makes a pending
 *  annual row an OFFER rather than an abandoned self-checkout. */
export const ANNUAL_SWITCH_CREDIT_REASON = 'monthly_payment_toward_annual';

export async function ledgerExists(): Promise<boolean> {
  const rows = (await sequelize.query(
    `SELECT to_regclass('public.subscription_renewal_reminders') AS t`,
    { type: QueryTypes.SELECT },
  )) as Array<{ t: string | null }>;
  return !!rows[0]?.t;
}

export interface LedgerRow {
  reminder_kind: string;
  status: string;
  sent_at: Date | null;
  payment_link: string | null;
  payment_ref: string | null;
}

/** Every reminder row already recorded for this subscription's current period,
 *  across all kinds. One query answers both "have we sent this one?" and "is
 *  there a link from the earlier reminder we should reuse?". */
export async function ledgerRowsForPeriod(subscriptionId: string, periodEnd: string): Promise<LedgerRow[]> {
  return (await sequelize.query(
    `SELECT reminder_kind, status, sent_at, payment_link, payment_ref
       FROM subscription_renewal_reminders
      WHERE subscription_id = :sid AND period_end = :pe`,
    { replacements: { sid: subscriptionId, pe: periodEnd }, type: QueryTypes.SELECT },
  )) as LedgerRow[];
}

/**
 * Every active subscription with the person attached. Deliberately unfiltered
 * beyond `status = 'active'`: the exclusions live in the pure selector so they
 * are testable, and so a dry run can report what it refused and why.
 *
 * The enrollment columns are carried for that reason. `subscriptions.status`
 * describes a paid term, not a person, and nothing retires it when a student
 * withdraws or is moved to a later cohort, so the selector needs the
 * enrollment's own lifecycle to decide whether this human should be mailed.
 */
export async function loadActiveSubscriptions(): Promise<RenewalSubscriptionRow[]> {
  return (await sequelize.query(
    `SELECT s.id, s.enrollment_id, s.plan, s.status, s.amount_cents,
            s.current_period_end, s.canceled_at, s.paysimple_schedule_id,
            e.email, e.full_name,
            e.status AS enrollment_status,
            e.access_starts_at,
            e.notifications_paused_at
       FROM subscriptions s
       JOIN enrollments e ON e.id = s.enrollment_id
      WHERE s.status = 'active'`,
    { type: QueryTypes.SELECT },
  )) as RenewalSubscriptionRow[];
}

/**
 * Pending annual subscriptions that staff offered a monthly member.
 *
 * Only rows whose enrollment still holds an AVAILABLE switch credit qualify. A
 * bare pending annual row means somebody opened the annual checkout and walked
 * away, which is not an offer, and treating it as one would silence that
 * member's real renewal notice. Once the offer is paid the credit is consumed
 * (status 'applied') and the row is no longer pending, so it drops out on its
 * own. The 30-day window is applied in the pure selector, not here, so a dry
 * run can be evaluated as of any date.
 */
export async function loadPendingAnnualOffers(): Promise<PendingAnnualOfferRow[]> {
  return (await sequelize.query(
    `SELECT offer.id, offer.enrollment_id, offer.created_at
       FROM subscriptions AS offer
      WHERE offer.status = 'pending'
        AND offer.plan = 'annual'
        AND EXISTS (
          SELECT 1 FROM account_credits credit
           WHERE credit.enrollment_id = offer.enrollment_id
             AND credit.reason = :reason
             AND credit.status = 'available')`,
    { replacements: { reason: ANNUAL_SWITCH_CREDIT_REASON }, type: QueryTypes.SELECT },
  )) as PendingAnnualOfferRow[];
}
