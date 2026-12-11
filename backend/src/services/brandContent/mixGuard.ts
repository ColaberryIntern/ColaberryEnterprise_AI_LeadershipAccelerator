/**
 * mixGuard (BE1.3, BCE-18): is a week's plan inside the brand's caps?
 *
 * - At most 3 offer posts (a post that names a Colaberry offer) in the week.
 * - No pillar above its max_per_week. A pillar below its min_per_week is reported as a note, not a
 *   failure: BCE-15 says an unfillable slot stays open rather than being filled with anything.
 * - At most one call to action per post.
 * Pure. Returns every problem, not the first, plus one readable line per check for the planner report.
 */

export const MAX_OFFER_POSTS_PER_WEEK = 3;

export interface PlannedPost {
  /** e.g. "mon/am" */
  slot: string;
  pillar: string;
  isOffer: boolean;
  ctas: readonly string[];
}

export interface PillarCap { key: string; label?: string; min_per_week: number; max_per_week: number }
export interface MixProgram { pillars: readonly PillarCap[] }

export interface MixProblem { rule: 'offer_cap' | 'pillar_cap' | 'unknown_pillar' | 'one_cta'; message: string }

export interface MixReport {
  ok: boolean;
  offerPosts: number;
  pillarCounts: Record<string, number>;
  problems: MixProblem[];
  notes: string[];
  /** Human-readable summary, one line per check. */
  lines: string[];
}

export function mixGuard(plan: readonly PlannedPost[], program: MixProgram, maxOffers = MAX_OFFER_POSTS_PER_WEEK): MixReport {
  const problems: MixProblem[] = [];
  const notes: string[] = [];

  const offerPosts = plan.filter((p) => p.isOffer).length;
  if (offerPosts > maxOffers) {
    problems.push({ rule: 'offer_cap', message: `${offerPosts} offer posts this week; the cap is ${maxOffers}.` });
  }

  const pillarCounts: Record<string, number> = Object.fromEntries(program.pillars.map((p) => [p.key, 0]));
  for (const p of plan) {
    if (!(p.pillar in pillarCounts)) {
      problems.push({ rule: 'unknown_pillar', message: `${p.slot}: pillar "${p.pillar}" is not in the program.` });
      continue;
    }
    pillarCounts[p.pillar] += 1;
  }
  for (const cap of program.pillars) {
    const n = pillarCounts[cap.key];
    const name = cap.label ?? cap.key;
    if (n > cap.max_per_week) problems.push({ rule: 'pillar_cap', message: `${name}: ${n} posts; the cap is ${cap.max_per_week}.` });
    else if (n < cap.min_per_week) notes.push(`${name}: ${n} posts; the target is at least ${cap.min_per_week}.`);
  }

  for (const p of plan) {
    if (p.ctas.length > 1) problems.push({ rule: 'one_cta', message: `${p.slot}: ${p.ctas.length} calls to action; use one.` });
  }

  const lines = [
    `Offer posts: ${offerPosts} of ${plan.length} (cap ${maxOffers})${offerPosts > maxOffers ? ' - OVER' : ''}`,
    `Pillars: ${program.pillars.map((c) => `${c.label ?? c.key} ${pillarCounts[c.key]}/${c.max_per_week}`).join(', ')}`,
    `Calls to action: ${plan.filter((p) => p.ctas.length > 1).length === 0 ? 'one or none per post' : 'some posts have more than one'}`,
    ...problems.map((p) => `PROBLEM: ${p.message}`),
    ...notes.map((n) => `Note: ${n}`),
  ];
  return { ok: problems.length === 0, offerPosts, pillarCounts, problems, notes, lines };
}
