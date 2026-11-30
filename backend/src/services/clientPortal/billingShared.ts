/**
 * Contract and billing (EP3.1), pieces staff and client code share. Pure: no database access.
 *
 * Visibility is DERIVED from status, never set by hand: a draft is internal, anything else is visible to the client.
 * The database CHECK (status <> 'draft' OR client_visible = false) refuses the one combination that would leak a draft.
 */
export class BillingRefused extends Error {
  readonly name = 'BillingRefused';
  constructor(message: string, readonly status: 400 | 404 | 409) { super(message); }
}

export const visibleFor = (status: string): boolean => status !== 'draft';

/** Today as YYYY-MM-DD in Central time (the business's dates), for sent_on / paid_on / signed_on defaults. */
export function todayYmd(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

/** BIGINT comes back from Postgres as a string; money leaves this module as an integer number of cents. */
export const cents = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isSafeInteger(n)) throw new BillingRefused('Amount out of range', 400);
  return n;
};

export const ymdOrNull = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
