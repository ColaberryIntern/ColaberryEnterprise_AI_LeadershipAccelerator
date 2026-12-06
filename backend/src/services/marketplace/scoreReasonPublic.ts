/**
 * Score reasons rewritten for copies that outlive 24 hours (Basecamp list description, the Basecamp Brief, the score
 * card PDF). CC-20261206-ab28, MK2.6 fix after the production check found "$9,000" in a list description.
 *
 * Why: scoreOpportunity writes reasons such as "Fixed $9,000 (5,000 or more)" and "7 proposals 5". The figure and the
 * count are the client's job data, which may not stay past 24 hours (Ali, 2026-12-06); the BAND is our reasoning and
 * stays. This module keeps the band and drops the figure. The board page (inside the 24 hours) keeps the full reason.
 *
 * Failure modes handled: an unknown reason shape still passes the final guard, which removes every money amount and
 * every "N proposals" count it finds. Not handled: a reason that carries job words in prose (none does today; the
 * service-fit reason names only our catalog's keywords).
 */

const MONEY = /\$\s?\d[\d,]*(?:\.\d+)?(?:\s?\/\s?hr)?/g;

function proposalBand(n: number): string {
  return n < 10 ? 'proposals under 10' : n < 20 ? 'proposals 10 to 19' : 'proposals 20 or more'; // never "N proposals": stays idempotent
}

/** The reason with the job's own figures replaced by our bands. Pure. */
export function publicReason(factor: unknown, reason: unknown): string {
  let r = String(reason ?? '');
  if (factor === 'budget') {
    r = r
      .replace(/^Fixed \$[\d,.]+ is under the \$([\d,]+) floor: auto-reject$/, 'Fixed budget under our $1 floor: auto-reject')
      .replace(/^Fixed \$[\d,.]+ \((.+)\)$/, 'Fixed budget, $1')
      .replace(/^Up to \$[\d,.]+\/hr \((.+)\)$/, 'Hourly rate, $1 an hour');
  }
  r = r.replace(/\b(\d+) proposals\b/g, (_m, n: string) => proposalBand(Number(n)));
  // Final guard, every factor: no money amount survives (our floor is written without "$" above).
  return r.replace(MONEY, 'an amount');
}
