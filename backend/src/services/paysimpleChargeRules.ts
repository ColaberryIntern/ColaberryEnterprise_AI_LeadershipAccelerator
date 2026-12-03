/* ------------------------------------------------------------------ */
/*  PaySimple charge ledger: pure rules (no I/O, fully unit-tested)     */
/*                                                                     */
/*  Which PaySimple payments count as OUR members' charges. Scope is by */
/*  ORIGIN (feedback: revenue counts only app-originated payments): a   */
/*  payment is linked only when our app recorded its id, or it was made */
/*  on a PaySimple schedule our app recorded. Never by amount or email. */
/*  A payment linked to several rows is still one payment (one row).    */
/* ------------------------------------------------------------------ */

/** PaySimple statuses that mean the money arrived. Same set as paymentSyncService. */
export const COLLECTED_STATUSES = new Set([
  'settled', 'authorized', 'captured', 'posted', 'paid', 'success', 'completed',
]);

export function isCollectedStatus(status: string | null | undefined): boolean {
  return COLLECTED_STATUSES.has(String(status ?? '').trim().toLowerCase());
}

export type LinkSource = 'subscription' | 'enrollment' | 'deposit_credit' | 'schedule' | 'manual';

/** A payment id or schedule id our app recorded, and the member it belongs to. */
export interface ChargeLink {
  kind: 'payment' | 'schedule';
  id: string;
  enrollmentId: string;
  subscriptionId: string | null;
  source: LinkSource;
}

/** The fields of a PaySimple payment the ledger keeps. */
export interface LedgerPayment {
  id: string;
  amount: number;
  status: string;
  paymentDate: string | null;
  scheduleId: string | null;
}

export interface LedgerRow {
  paysimplePaymentId: string;
  enrollmentId: string;
  subscriptionId: string | null;
  scheduleId: string | null;
  amountCents: number;
  status: string;
  collected: boolean;
  paymentDate: string | null;
  linkSource: LinkSource;
}

// When one payment id is recorded in several places, the most specific record wins.
const PRIORITY: Record<LinkSource, number> = {
  manual: 0, subscription: 1, deposit_credit: 2, enrollment: 3, schedule: 4,
};

/** PaySimple's "no schedule" is 0 or empty; treat both as none. */
export function normalizeScheduleId(raw: unknown): string | null {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  return s === '' || s === '0' ? null : s;
}

/**
 * Builds one ledger row per linked payment. `payments` must hold every payment the caller
 * could fetch, keyed by id. A linked id that PaySimple did not return is reported in
 * `missing` instead of being guessed. Deterministic: same input, same output.
 */
export function planLedger(
  links: ChargeLink[],
  payments: Map<string, LedgerPayment>,
): { rows: LedgerRow[]; missing: string[] } {
  const byPayment = new Map<string, ChargeLink>();
  const bySchedule = new Map<string, ChargeLink>();
  for (const link of links) {
    const target = link.kind === 'payment' ? byPayment : bySchedule;
    const current = target.get(link.id);
    if (!current || PRIORITY[link.source] < PRIORITY[current.source]) target.set(link.id, link);
  }

  const rows = new Map<string, LedgerRow>();
  const missing: string[] = [];
  const toRow = (p: LedgerPayment, link: ChargeLink): LedgerRow => ({
    paysimplePaymentId: p.id,
    enrollmentId: link.enrollmentId,
    subscriptionId: link.subscriptionId,
    scheduleId: normalizeScheduleId(p.scheduleId),
    amountCents: Math.round(Number(p.amount) * 100),
    status: p.status,
    collected: isCollectedStatus(p.status),
    paymentDate: p.paymentDate,
    linkSource: link.source,
  });

  for (const [id, link] of byPayment) {
    const p = payments.get(id);
    if (p) rows.set(id, toRow(p, link));
    else missing.push(id);
  }
  for (const p of payments.values()) {
    if (rows.has(p.id)) continue;
    const sched = normalizeScheduleId(p.scheduleId);
    const link = sched ? bySchedule.get(sched) : undefined;
    if (link) rows.set(p.id, toRow(p, link));
  }
  return {
    rows: [...rows.values()].sort((a, b) => a.paysimplePaymentId.localeCompare(b.paysimplePaymentId)),
    missing: missing.sort(),
  };
}

/** A payment id: digits only, so a stray value can never reach a PaySimple URL. */
export function isPaymentId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{1,20}$/.test(raw);
}
