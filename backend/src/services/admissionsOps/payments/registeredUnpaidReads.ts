/**
 * The reads behind classifyRegisteredUnpaid. READ ONLY: the platform is read with Enrollment.findAll, PaySimple with GET
 * requests only (a test asserts every request is a GET). Nothing here can write, charge, refund or email.
 *
 * Only what the rules need leaves this file: enrollment status/type/payment_status/date, and payment status/date plus
 * schedule state. Never a name, card, bank or amount.
 *
 * PaySimple customers: the id stored on the enrollment (an ID link, strongest) plus an exact-email search (PaySimple
 * sometimes ignores the ?email filter, so the exact-match guard is kept). Up to MAX_CUSTOMERS are read, because the hosted
 * payment page can create a second customer for the same person.
 * Payments: GET /v4/customer/{id}/payments, the whole history. If that call fails, fall back to the newest 600 account
 * payments filtered to the customer (how paysimpleAdapter.ts reads them) and mark the history incomplete.
 * Schedules: GET /v4/customer/{id}/recurringpayments (docs/RECURRING_BILLING_EXPOSURE.md), graded by readScheduleState.
 *
 * Timeouts and retries are apiRequest's (paysimpleService.ts). Any PaySimple failure after the fallback makes the view
 * 'unavailable' with its error class, which the classifier turns into "Can't tell".
 */
import { Op, col, fn, where as sqlWhere } from 'sequelize';
import Enrollment from '../../../models/Enrollment';
import Subscription from '../../../models/Subscription';
import { apiRequest, PaySimpleError, type PaySimpleCustomer, type PaySimplePayment } from '../../paysimpleService';
import { readScheduleState } from '../../paysimpleScheduleState';
import { env } from '../../../config/env';
import type { EnrollmentRecord, PaySimpleView, PaymentRecord } from './registeredUnpaid';

export type PaySimpleGet = <T>(path: string) => Promise<T>;

export interface EnrollmentRow extends EnrollmentRecord { paysimple_customer_id: string | null }

export interface ReadDeps {
  findEnrollments(email: string): Promise<EnrollmentRow[]>;
  /** Null when PaySimple is not configured in this environment. */
  paysimpleGet: PaySimpleGet | null;
}

const MAX_CUSTOMERS = 3;
const WINDOW_PAGES = 3; // 3 x 200 newest account payments
const ID = /^\d{1,12}$/;

const asList = (res: unknown): unknown[] | null => {
  if (Array.isArray(res)) return res;
  const inner = (res as { Response?: unknown } | null)?.Response;
  return Array.isArray(inner) ? inner : null;
};

const toPayment = (p: PaySimplePayment): PaymentRecord => ({ status: String(p.Status ?? 'Unknown'), date: p.PaymentDate ?? null });

const errorClassOf = (err: unknown): string => (err instanceof PaySimpleError ? err.errorClass : 'UpstreamUnavailable');

async function customerIds(get: PaySimpleGet, email: string, linked: string[]): Promise<string[]> {
  const ids = new Set(linked.filter((x) => ID.test(x)));
  const want = email.trim().toLowerCase();
  const list = asList(await get<unknown>(`/v4/customer?email=${encodeURIComponent(want)}`));
  if (!list) throw new PaySimpleError('PaySimple customer search did not return a list', 'ContractViolation');
  for (const c of list as PaySimpleCustomer[]) if ((c.Email ?? '').trim().toLowerCase() === want) ids.add(String(c.Id));
  return [...ids].slice(0, MAX_CUSTOMERS);
}

interface PaymentsRead { payments: PaymentRecord[]; complete: boolean; note: string | null }

async function paymentsFor(get: PaySimpleGet, id: string): Promise<PaymentsRead> {
  let note: string;
  try {
    const list = asList(await get<unknown>(`/v4/customer/${id}/payments`));
    if (list) return { payments: (list as PaySimplePayment[]).map(toPayment), complete: true, note: null };
    note = 'The full PaySimple history came back in an unexpected shape (ContractViolation), so the newest account payments were searched instead.';
  } catch (err) {
    // Not swallowed: the fallback below runs, and this note travels into the verdict's reasons.
    note = `The full PaySimple history could not be read (${errorClassOf(err)}), so the newest account payments were searched instead.`;
  }
  const out: PaymentRecord[] = [];
  for (let page = 1; page <= WINDOW_PAGES; page++) {
    const rows = asList(await get<unknown>(`/v4/payment?pagesize=200&page=${page}&sortby=PaymentDate&direction=DESC`));
    if (!rows) throw new PaySimpleError('PaySimple payment list is not a list', 'ContractViolation');
    for (const p of rows as PaySimplePayment[]) if (String(p.CustomerId) === id) out.push(toPayment(p));
    if (rows.length < 200) return { payments: out, complete: true, note }; // reached the oldest payment
  }
  return { payments: out, complete: false, note };
}

async function schedulesFor(get: PaySimpleGet, id: string) {
  const list = asList(await get<unknown>(`/v4/customer/${id}/recurringpayments`));
  if (!list) throw new PaySimpleError('PaySimple schedule list is not a list', 'ContractViolation');
  return list.map(readScheduleState);
}

export async function readPaySimple(get: PaySimpleGet | null, email: string, linked: string[]): Promise<PaySimpleView> {
  if (!get) return { kind: 'unavailable', error_class: 'NotConnected' };
  try {
    const ids = await customerIds(get, email, linked);
    if (!ids.length) return { kind: 'no_customer' };
    const view: Extract<PaySimpleView, { kind: 'read' }> = { kind: 'read', payments: [], paymentsComplete: true, schedules: [], notes: [] };
    if (ids.length > 1) view.notes.push(`${ids.length} PaySimple customers match this person; all of them were read.`);
    for (const id of ids) {
      const [p, s] = await Promise.all([paymentsFor(get, id), schedulesFor(get, id)]);
      view.payments.push(...p.payments);
      view.paymentsComplete = view.paymentsComplete && p.complete;
      view.schedules.push(...s);
      if (p.note && !view.notes.includes(p.note)) view.notes.push(p.note);
    }
    return view;
  } catch (err) {
    return { kind: 'unavailable', error_class: errorClassOf(err) };
  }
}

export async function readPerson(email: string, deps: ReadDeps): Promise<{ enrollments: EnrollmentRecord[]; paysimple: PaySimpleView }> {
  const want = email.trim().toLowerCase();
  if (!want.includes('@')) return { enrollments: [], paysimple: { kind: 'no_customer' } };
  const rows = await deps.findEnrollments(want);
  const linked = rows.map((r) => r.paysimple_customer_id).filter((x): x is string => Boolean(x));
  const paysimple = await readPaySimple(deps.paysimpleGet, want, linked);
  return { enrollments: rows.map(({ paysimple_customer_id: _drop, ...e }) => e), paysimple };
}

const ATTRS = ['id', 'status', 'enrollment_type', 'tier', 'payment_status', 'paysimple_customer_id', 'created_at'];

/**
 * The plans that still hold access open (the same statuses conversionState.ts counts): a comp row is a granted $0 seat, a
 * monthly or annual row is a paid plan. One read answers both.
 */
async function livePlans(enrollmentId: string): Promise<{ comp_seat: boolean; paid_plan: boolean }> {
  const rows = await Subscription.findAll({ where: { enrollment_id: enrollmentId, status: { [Op.in]: ['active', 'past_due'] } }, attributes: ['plan'] });
  const plans = rows.map((r) => String(r.get('plan')));
  return { comp_seat: plans.includes('comp'), paid_plan: plans.some((p) => p === 'monthly' || p === 'annual') };
}

/** The live dependencies: the platform database (read only) and PaySimple GETs. */
export const liveReadDeps: ReadDeps = {
  async findEnrollments(email) {
    const rows = await Enrollment.findAll({ where: sqlWhere(fn('lower', col('email')), email), attributes: ATTRS, limit: 10 });
    return Promise.all(rows.map(async (r) => {
      const g = (k: string) => { const v = r.get(k); return v === null || v === undefined ? null : v; };
      const created = g('created_at');
      return {
        status: g('status') as string | null, enrollment_type: g('enrollment_type') as string | null,
        tier: g('tier') as string | null, ...(await livePlans(String(g('id')))),
        payment_status: g('payment_status') as string | null,
        paysimple_customer_id: g('paysimple_customer_id') === null ? null : String(g('paysimple_customer_id')),
        registered_at: created ? new Date(created as string).toISOString() : null,
      };
    }));
  },
  paysimpleGet: env.paysimpleApiUser ? (path) => apiRequest('GET', path) : null,
};
