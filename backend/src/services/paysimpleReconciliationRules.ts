/* ------------------------------------------------------------------ */
/*  PaySimple reconciliation: pure rules (no I/O, fully unit-tested)   */
/*                                                                     */
/*  THE QUESTION THIS ANSWERS, and the one it refuses to answer.       */
/*                                                                     */
/*  On 2026-12-03 the open house was described as producing seven or   */
/*  eight annual subscriptions. Three enrollments show as paid since   */
/*  1 December. No enrollment created since then carries a PaySimple   */
/*  customer, invoice or payment id at all, because the hosted payment */
/*  page mints its own customer and never writes back to us. So money  */
/*  can arrive at PaySimple and leave no trace on the member record.   */
/*                                                                     */
/*  This module answers: OF THE MONEY PAYSIMPLE COLLECTED IN A WINDOW, */
/*  how much can we tie to a member, and what is the remainder?        */
/*                                                                     */
/*  It does NOT decide who the remainder belongs to, and it never      */
/*  moves a payment into revenue. That restraint is not caution for    */
/*  its own sake, it is a scar: paysimpleChargeRules states the scope  */
/*  rule as "a payment is linked only when our app recorded its id...  */
/*  Never by amount or email", and PAYSIMPLE_PAYMENT_SYNC.md records   */
/*  what happened when that was tried - a dry run matching on email    */
/*  "would falsely mark 46 paid vs the 1 real membership", because the */
/*  same gateway carries years of unrelated bootcamp and tuition       */
/*  charges for people who now also hold a platform enrollment.        */
/*                                                                     */
/*  So an email match here is produced as a HINT for a human to read   */
/*  and is never written anywhere. The existing manual link path       */
/*  (paysimple_charges.link_source = 'manual') is how a confirmed      */
/*  match gets recorded, by a person, one at a time.                   */
/* ------------------------------------------------------------------ */

import { isCollectedStatus, normalizeScheduleId } from './paysimpleChargeRules';

/** One payment as the PaySimple list endpoint describes it, narrowed to what we use. */
export interface ListedPayment {
  id: string;
  amountCents: number;
  status: string;
  paymentDate: string | null;
  scheduleId: string | null;
  customerId: string | null;
  customerName: string | null;
}

/** Everything our app already knows how to attribute, by origin. */
export interface KnownAttribution {
  /** PaySimple payment ids our app recorded (subscriptions, enrollments, credits, ledger). */
  paymentIds: ReadonlySet<string>;
  /** PaySimple recurring-schedule ids our app recorded. A charge on one of these is ours. */
  scheduleIds: ReadonlySet<string>;
}

export type Bucket = 'attributed' | 'unattributed' | 'not_collected' | 'out_of_window';

export interface ClassifiedPayment extends ListedPayment {
  bucket: Bucket;
  /** Why it landed in `attributed`, for the report. Null otherwise. */
  attributedBy: 'payment_id' | 'schedule_id' | null;
}

export interface BucketTotal {
  count: number;
  amountCents: number;
}

export interface ReconciliationReport {
  windowStartIso: string;
  windowEndIso: string;
  /** Everything the list endpoint returned, before windowing. */
  listedCount: number;
  attributed: BucketTotal;
  unattributed: BucketTotal;
  notCollected: BucketTotal;
  outOfWindow: BucketTotal;
  /** attributed + unattributed. The honest "cash collected in the window" number. */
  collected: BucketTotal;
  /** The rows a human has to look at. Collected money we cannot tie to anyone. */
  unattributedRows: ClassifiedPayment[];
}

const EMPTY = (): BucketTotal => ({ count: 0, amountCents: 0 });

const add = (t: BucketTotal, cents: number): void => {
  t.count += 1;
  t.amountCents += cents;
};

/** Money in cents, rounded. PaySimple sends dollars as a number; floats do not survive summing. */
export function toCents(amount: number | string | null | undefined): number {
  const n = typeof amount === 'number' ? amount : Number(String(amount ?? '').trim());
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/**
 * Is this payment inside [since, until]? A payment with no date is treated as IN the
 * window rather than silently dropped: an undated collected payment is exactly the kind
 * of thing a reconciliation exists to surface, and excluding it would hide money.
 */
export function inWindow(paymentDate: string | null, sinceMs: number, untilMs: number): boolean {
  if (!paymentDate) return true;
  const t = Date.parse(paymentDate);
  if (!Number.isFinite(t)) return true;
  return t >= sinceMs && t <= untilMs;
}

/**
 * Classify one payment. Order matters: window first (so an old charge never counts),
 * then whether the money actually arrived, then whether we can attribute it.
 */
export function classify(
  p: ListedPayment,
  known: KnownAttribution,
  sinceMs: number,
  untilMs: number,
): ClassifiedPayment {
  if (!inWindow(p.paymentDate, sinceMs, untilMs)) {
    return { ...p, bucket: 'out_of_window', attributedBy: null };
  }
  if (!isCollectedStatus(p.status)) {
    return { ...p, bucket: 'not_collected', attributedBy: null };
  }
  if (known.paymentIds.has(p.id)) {
    return { ...p, bucket: 'attributed', attributedBy: 'payment_id' };
  }
  const sched = normalizeScheduleId(p.scheduleId);
  if (sched && known.scheduleIds.has(sched)) {
    return { ...p, bucket: 'attributed', attributedBy: 'schedule_id' };
  }
  return { ...p, bucket: 'unattributed', attributedBy: null };
}

/**
 * Reconcile a window. Pure: same inputs give the same report every time, which is what
 * makes this safe to run on a schedule and safe to re-run after a timeout.
 */
export function reconcile(
  listed: readonly ListedPayment[],
  known: KnownAttribution,
  since: Date,
  until: Date,
): ReconciliationReport {
  const sinceMs = since.getTime();
  const untilMs = until.getTime();

  const attributed = EMPTY();
  const unattributed = EMPTY();
  const notCollected = EMPTY();
  const outOfWindow = EMPTY();
  const unattributedRows: ClassifiedPayment[] = [];

  // One payment id may appear twice across pages; count it once.
  const seen = new Set<string>();

  for (const p of listed) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);

    const c = classify(p, known, sinceMs, untilMs);
    switch (c.bucket) {
      case 'attributed': add(attributed, c.amountCents); break;
      case 'not_collected': add(notCollected, c.amountCents); break;
      case 'out_of_window': add(outOfWindow, c.amountCents); break;
      default:
        add(unattributed, c.amountCents);
        unattributedRows.push(c);
    }
  }

  unattributedRows.sort((a, b) => {
    const ta = a.paymentDate ? Date.parse(a.paymentDate) : 0;
    const tb = b.paymentDate ? Date.parse(b.paymentDate) : 0;
    return tb - ta;
  });

  return {
    windowStartIso: since.toISOString(),
    windowEndIso: until.toISOString(),
    listedCount: seen.size,
    attributed,
    unattributed,
    notCollected,
    outOfWindow,
    collected: {
      count: attributed.count + unattributed.count,
      amountCents: attributed.amountCents + unattributed.amountCents,
    },
    unattributedRows,
  };
}

/* ------------------------------------------------------------------ */
/*  Hints. Read by a human, written nowhere.                           */
/* ------------------------------------------------------------------ */

/** A member we could show next to an unattributed payment, so a person can judge. */
export interface MemberIndexEntry {
  enrollmentId: string;
  fullName: string | null;
  email: string | null;
}

export interface MatchHint {
  paymentId: string;
  enrollmentId: string;
  email: string | null;
  basis: 'exact_name';
  /** Always false. Present so no caller can mistake a hint for a decision. */
  applied: false;
}

const normName = (s: string | null | undefined): string =>
  String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Suggest, for each unattributed payment, the member whose name matches the payer's.
 *
 * Name only, and only an exact normalized match. Email is deliberately NOT used even
 * though it reads like the stronger signal: the payer email on this gateway belongs to
 * whoever holds the card, and matching on it is the exact move that produced 46 false
 * positives. A name shown beside a payment is a prompt to go and check; an email match
 * invites someone to treat it as proof.
 *
 * A payer matching more than one member yields NO hint. An ambiguous suggestion is worse
 * than none, because it is the one a tired reader accepts.
 */
export function suggestHints(
  rows: readonly ClassifiedPayment[],
  members: readonly MemberIndexEntry[],
): MatchHint[] {
  const byName = new Map<string, MemberIndexEntry[]>();
  for (const m of members) {
    const k = normName(m.fullName);
    if (!k) continue;
    const list = byName.get(k);
    if (list) list.push(m);
    else byName.set(k, [m]);
  }

  const hints: MatchHint[] = [];
  for (const r of rows) {
    const k = normName(r.customerName);
    if (!k) continue;
    const candidates = byName.get(k);
    if (!candidates || candidates.length !== 1) continue;
    hints.push({
      paymentId: r.id,
      enrollmentId: candidates[0].enrollmentId,
      email: candidates[0].email,
      basis: 'exact_name',
      applied: false,
    });
  }
  return hints;
}

/** Dollars for display. Cents are the currency everywhere else in this module. */
export function fmtUsd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const v = Math.abs(cents) / 100;
  return `${sign}$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
