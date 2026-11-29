/**
 * PaySimple, read live (AO3.2, M0 Q4 default). READ ONLY: every call is apiRequest('GET', ...); nothing here can
 * charge, refund, void or create (a test asserts every request method is GET).
 *
 * No card or bank data ever leaves this file: outputs are only the typed StatusFact / SourceEvent / SourcePersonRef,
 * built field by field (status, amount, date), never a raw PaySimple object.
 *
 * Matching: email exactly (PaySimple sometimes ignores the ?email filter, so the exact-match guard from
 * paysimpleService.findCustomerByEmail is kept) or the PaySimple customer id. Phone is not a reliable PaySimple key,
 * so a phone lookup returns nothing rather than guessing.
 * Payments: PaySimple has no per-customer list in the code we use, so the newest 600 account payments (3 pages) are
 * read and filtered to this customer; when none falls in that window the fact says so explicitly. Recurring
 * schedules are read too (GET /v4/recurringpayment, paged, exact CustomerId).
 */
import { apiRequest, PaySimpleError, type PaySimpleCustomer, type PaySimplePayment } from '../../paysimpleService';
import { env } from '../../../config/env';
import { SourceError, type PersonQuery, type SourceAdapter, type SourceEvent, type SourcePersonRef, type StatusFact } from './sourceTypes';

type Requester = <T>(method: 'GET', path: string) => Promise<T>;
const PAYMENT_WINDOW = 600; // 3 pages of 200, newest first
const SCHEDULE_PAGES = 10; // up to 2,000 schedules (the account holds well over 1,000)
const MAP: Record<string, SourceError['error_class']> = {
  TimeoutError: 'TimeoutError', RateLimitError: 'UpstreamUnavailable', UpstreamUnavailable: 'UpstreamUnavailable', UpstreamError: 'UpstreamUnavailable',
  AuthError: 'AuthError', ValidationError: 'ContractViolation', ContractViolation: 'ContractViolation',
};

export function makePaysimpleAdapter(request: Requester = (m, p) => apiRequest(m, p), configured: () => boolean = () => Boolean(env.paysimpleApiUser)): SourceAdapter {
  const get = async <T>(path: string): Promise<T> => {
    if (!configured()) throw new SourceError('NotConnected', 'PaySimple credentials are not set', 'paysimple');
    try { return await request<T>('GET', path); } catch (err) {
      if (err instanceof SourceError) throw err;
      const cls = err instanceof PaySimpleError ? MAP[err.errorClass] ?? 'UpstreamUnavailable' : 'UpstreamUnavailable';
      throw new SourceError(cls, `PaySimple GET ${path.split('?')[0]} failed`, 'paysimple');
    }
  };
  const toRef = (c: PaySimpleCustomer): SourcePersonRef => ({ system: 'paysimple', system_id: String(c.Id), email: c.Email ?? null, phone: null,
    display_name: [c.FirstName, c.LastName].filter(Boolean).join(' ') });
  async function find(q: PersonQuery): Promise<PaySimpleCustomer[]> {
    if ('phone' in q) return [];
    if ('systemId' in q) {
      if (!/^\d{1,12}$/.test(q.systemId)) return [];
      const c = await get<PaySimpleCustomer | null>(`/v4/customer/${q.systemId}`);
      return c ? [c] : [];
    }
    const want = q.email.trim().toLowerCase();
    if (!want.includes('@')) return [];
    const list = await get<PaySimpleCustomer[]>(`/v4/customer?email=${encodeURIComponent(want)}`);
    if (!Array.isArray(list)) throw new SourceError('ContractViolation', 'PaySimple customer search did not return a list', 'paysimple');
    return list.filter((c) => (c.Email ?? '').trim().toLowerCase() === want);
  }
  async function payments(customerId: string): Promise<PaySimplePayment[]> {
    if (!/^\d{1,12}$/.test(customerId)) return [];
    const out: PaySimplePayment[] = [];
    for (let page = 1; page <= 3; page++) {
      const rows = await get<PaySimplePayment[]>(`/v4/payment?pagesize=200&page=${page}&sortby=PaymentDate&direction=DESC`);
      if (!Array.isArray(rows)) throw new SourceError('ContractViolation', 'PaySimple payment list is not a list', 'paysimple');
      out.push(...rows.filter((p) => String(p.CustomerId) === customerId));
      if (rows.length < 200) break;
    }
    return out;
  }
  /** The customer's recurring schedules, read like billingGatewayState.ts: GET /v4/recurringpayment, paged (the account
   *  holds well over a thousand schedules), filtered to this exact CustomerId. Only status and amount are kept. */
  async function schedules(customerId: string): Promise<Array<{ status: string; amount: number | null }>> {
    if (!/^\d{1,12}$/.test(customerId)) return [];
    const out: Array<{ status: string; amount: number | null }> = [];
    for (let page = 1; page <= SCHEDULE_PAGES; page++) {
      const res = await get<unknown>(`/v4/recurringpayment?page=${page}&pagesize=200`);
      const rows = Array.isArray(res) ? res : (res as { Response?: unknown })?.Response;
      if (!Array.isArray(rows)) throw new SourceError('ContractViolation', 'PaySimple schedule list is not a list', 'paysimple');
      for (const r of rows as Array<{ CustomerId?: number | string; ScheduleStatus?: string; PaymentAmount?: number }>) {
        if (String(r.CustomerId) === customerId) out.push({ status: String(r.ScheduleStatus ?? 'Unknown'), amount: typeof r.PaymentAmount === 'number' ? r.PaymentAmount : null });
      }
      if (rows.length < 200) break;
    }
    return out;
  }
  return {
    id: 'paysimple', name: 'PaySimple', recordFor: 'Transactions and recurring payments', connection: 'live',
    async health() { await get<unknown>('/v4/payment?pagesize=1&page=1'); return { status: 'ok', error_class: null }; },
    async lastSyncedAt() { return new Date(); },
    async findPerson(q) { return (await find(q)).map(toRef); },
    /** Always says something for a known customer: an absent payment or schedule is stated, never an empty answer
     *  that would read the same as "no payments" or "not looked". */
    async statusFacts(id): Promise<StatusFact[]> {
      if (!/^\d{1,12}$/.test(id)) return [];
      const now = new Date().toISOString();
      const [pays, scheds] = await Promise.all([payments(id), schedules(id)]);
      const latest = pays[0];
      const payFact: StatusFact = latest
        ? { system: 'paysimple', kind: 'financial', value: /fail|return|declin/i.test(latest.Status) ? 'Payment failing' : latest.Status,
          detail: `Latest payment ${latest.Status.toLowerCase()}`, as_of: latest.PaymentDate ?? now }
        : { system: 'paysimple', kind: 'financial', value: 'No recent payment found',
          detail: `No payment for this customer in the newest ${PAYMENT_WINDOW} account payments; older payments were not read`, as_of: now };
      const schedFacts: StatusFact[] = scheds.length
        ? scheds.map((s) => ({ system: 'paysimple', kind: 'financial', value: `Recurring schedule ${s.status.toLowerCase()}`,
          detail: s.amount === null ? null : `Schedule amount ${s.amount.toFixed(2)}`, as_of: now }))
        : [{ system: 'paysimple', kind: 'financial', value: 'No recurring schedule', detail: null, as_of: now }];
      return [payFact, ...schedFacts];
    },
    async history(id): Promise<SourceEvent[]> {
      return (await payments(id)).slice(0, 20).map((p) => ({ system: 'paysimple', at: p.PaymentDate ?? new Date(0).toISOString(), kind: 'payment',
        summary: `Payment ${p.Status.toLowerCase()}, ${p.Amount.toFixed(2)}`, ref: String(p.Id) }));
    },
  };
}

export const paysimpleAdapter = makePaysimpleAdapter();
