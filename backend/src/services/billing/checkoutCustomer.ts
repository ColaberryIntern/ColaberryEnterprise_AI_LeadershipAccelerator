/* Which PaySimple customer a checkout bills. Split out of subscriptionService.ts
 * (2026-12-04), which was over the 500-line ceiling. */
import { Op } from 'sequelize';
import { Enrollment, Subscription } from '../../models';
import { findOrCreateCustomer, getCustomerByIdStrict } from '../paysimpleService';
import { isPaymentsOutage } from './checkoutOutage';

/**
 * The PaySimple customer to bill this checkout against, reusing one we already
 * created for this person before minting another.
 *
 * PaySimple's `GET /v4/customer?email=` filter is not honored server-side — it returns
 * page 1 of the whole merchant account — so findCustomerByEmail's correctness guard
 * (added after a shared customer id leaked across people) rejects every result and
 * reports "not found". That is right, but it turns findOrCreateCustomer into
 * create-every-time: Arinze Ohagwu's four checkout attempts on 2026-08-10 minted four
 * duplicate customers. Checking what WE already stored fixes the repeat-attempt case
 * without depending on a broken upstream filter.
 *
 * But a stored id is only a cache, and this cache was poisoned. Before the guard landed,
 * findCustomerByEmail returned page-1-row-0 of the whole account for every lookup, so
 * customer 7095991 (Victor Oragwu, a 2016 bootcamp customer) was written onto four
 * different people's subscription rows and three enrollments. Reading that cache back
 * unchecked would re-serve a stranger's customer id into a live checkout forever. So every
 * cached id is verified against PaySimple and rejected unless the customer record it
 * points at carries this enrollment's email.
 *
 * Outages (2026-12-04): the verification used to treat ANY lookup failure as "not
 * owned" and mint a fresh customer. While PaySimple was blocking us, that meant every
 * retry was one step from a duplicate. Now a 404 still means "not owned", but an
 * outage-class failure aborts the checkout (the caller reports payments_unavailable)
 * instead of minting.
 */
async function ownedByEnrollment(customerId: string, enrollment: Enrollment): Promise<boolean> {
  const want = (enrollment.email || '').trim().toLowerCase();
  if (!want) return false;
  // Throws on outage (propagates: no mint). Null only when PaySimple says the id does not exist.
  const customer = await getCustomerByIdStrict(customerId);
  if (!customer) return false;
  return (customer.Email || '').trim().toLowerCase() === want;
}

async function priorSubscriptionCustomerId(enrollment: Enrollment): Promise<string | null> {
  // A database failure here is not a payments outage: fall through and mint, as before.
  try {
    const prior = await Subscription.findOne({
      where: { enrollment_id: enrollment.id, paysimple_customer_id: { [Op.ne]: null } },
      order: [['created_at', 'DESC']],
      attributes: ['paysimple_customer_id'],
    });
    return prior?.paysimple_customer_id ? String(prior.paysimple_customer_id) : null;
  } catch (err: any) {
    console.error('[Subscription] prior customer lookup failed (non-fatal):', err?.message);
    return null;
  }
}

/** Save a freshly minted id on the enrollment straight away, so a retry after a failed
 *  payment-link call reuses it instead of minting another. Best-effort. */
async function rememberCustomerId(enrollment: Enrollment, customerId: string): Promise<void> {
  if (String(enrollment.paysimple_customer_id || '') === customerId) return;
  try {
    await enrollment.update({ paysimple_customer_id: customerId });
  } catch (err: any) {
    console.error('[Subscription] enrollment customer-id save failed (non-fatal):', err?.message);
  }
}

export async function resolveCheckoutCustomerId(enrollment: Enrollment): Promise<string> {
  if (enrollment.paysimple_customer_id) {
    const stored = String(enrollment.paysimple_customer_id);
    if (await ownedByEnrollment(stored, enrollment)) return stored;
    console.warn(
      `[Subscription] enrollment ${enrollment.id} carries paysimple_customer_id ${stored} that does not belong to it - ignoring and minting a fresh customer`
    );
  }

  const priorId = await priorSubscriptionCustomerId(enrollment);
  if (priorId) {
    let owned = false;
    try {
      owned = await ownedByEnrollment(priorId, enrollment);
    } catch (err) {
      if (isPaymentsOutage(err)) throw err; // never mint during an outage
      console.error('[Subscription] prior customer verification failed (non-fatal):', (err as any)?.message);
    }
    if (owned) {
      await rememberCustomerId(enrollment, priorId);
      return priorId;
    }
    console.warn(`[Subscription] prior subscription for enrollment ${enrollment.id} carries paysimple_customer_id ${priorId} that does not belong to it - ignoring`);
  }

  const customer = await findOrCreateCustomer({
    fullName: enrollment.full_name || 'Student',
    email: enrollment.email,
    company: enrollment.company || 'Individual',
    phone: enrollment.phone || undefined,
  });
  const minted = String(customer.Id);
  await rememberCustomerId(enrollment, minted);
  return minted;
}
