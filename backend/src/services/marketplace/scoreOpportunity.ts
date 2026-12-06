/**
 * scoreOpportunity - the marketplace opportunity score, 0 to 100 with a one-line reason per factor (Marketplace Intake
 * MK1.5, CC-20261206-ab28; build spec section 4, implemented exactly). PURE and deterministic: no I/O, no Date.now
 * (now is a parameter), so the same input always gives the same output and rescoring changes nothing.
 *
 *   Service fit 35   existing deterministic matcher (serviceMatcher.ts) on title + description + skills against the
 *                    active catalog; best match strong 35 / moderate 20 / weak 8 / none 0. No NAICS for marketplace jobs.
 *   Budget 20        fixed max >= 5,000 -> 20; 2,500-4,999 -> 10; 1,000-2,499 -> 4; under 1,000 -> AUTO-REJECT.
 *                    hourly max rate >= 75 -> 20; 50-74 -> 12; 35-49 -> 6; under 35 -> 0. Unknown budget -> 6.
 *   Client 15        payment verified 6; total spent >= 10K 4 (>= 1K 2); hire rate >= 50% 3; reviews >= 4.5 2.
 *                    Missing data scores 0 for that part, never an error.
 *   Proof 15         a matched service with >= 1 CONFIRMED case study 10; a demo link on that service 5.
 *   Speed 15         posted < 2 h ago 8 (< 24 h 4); proposals < 10 5 (< 20 2); an unknown value scores half points.
 *   Bands            go >= 70, look 50-69, pass < 50 (the same cut points as boardDecisionBrief.bidScore).
 *                    Auto-reject wins over any score: rejected = true and band = 'pass' whatever the number.
 *
 * Assumptions logged (MK1.5): (1) proof is read per matched service and the best one counts ("that service" in the
 * spec), so a demo on one service and a case study on another do not add up; (2) half points are kept as .5 in the
 * breakdown and the total is rounded once at the end; (3) an amount-less fixed or hourly job counts as unknown (6);
 * (4) the spec labels speed and competition 15 points but its rules sum to 8 + 5 = 13, so the best possible score is
 * 98. Implemented as written (the row max stays 15 to match the table); flagged to Ali rather than silently re-weighted.
 */
import { matchServicesToOpportunity, type MatchStrength, type MatcherServiceInput } from '../factory/serviceMatcher';
import type { ClientSignals } from './opportunityRepo';

export const GO_AT = 70;
export const LOOK_AT = 50;
export const REJECT_BELOW = 1_000;
export const FIT_POINTS: Readonly<Record<MatchStrength | 'none', number>> = { strong: 35, moderate: 20, weak: 8, none: 0 };
const HOUR = 3_600_000;

export type Band = 'go' | 'look' | 'pass';
export type Factor = 'service_fit' | 'budget' | 'client_quality' | 'proof_ready' | 'speed_competition';
export interface BreakdownLine { factor: Factor; points: number; max: number; reason: string }

/** The opportunity fields the score reads (a stored Opportunity satisfies this). */
export interface ScorableOpportunity {
  title: string; description?: string | null; skills?: string[] | null;
  budgetType?: string | null; budgetMin?: number | null; budgetMax?: number | null;
  client?: ClientSignals | null; proposalsCount?: number | null; postedAt?: Date | string | null;
}
/** A catalog service: matcher input plus the demo link (MK1.1). */
export interface ScoringService extends MatcherServiceInput { demoUrl?: string | null }
/** Confirmed case-study ids per service id (only links whose state is confirmed count as proof). */
export type ConfirmedProof = Readonly<Record<string, ReadonlyArray<string>>>;

export interface OpportunityScore {
  score: number; band: Band; rejected: boolean; breakdown: BreakdownLine[];
  matchedServiceIds: string[]; matchedCaseStudyIds: string[];
}

const money = (n: number): string => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function bandFor(score: number): Band {
  return score >= GO_AT ? 'go' : score >= LOOK_AT ? 'look' : 'pass';
}

export function scoreBudget(op: ScorableOpportunity): { line: BreakdownLine; rejected: boolean } {
  const amount = finite(op.budgetMax) ? op.budgetMax : finite(op.budgetMin) ? op.budgetMin : null;
  const line = (points: number, reason: string): BreakdownLine => ({ factor: 'budget', points, max: 20, reason });
  if (op.budgetType === 'fixed' && amount !== null) {
    if (amount < REJECT_BELOW) return { line: line(0, `Fixed ${money(amount)} is under the ${money(REJECT_BELOW)} floor: auto-reject`), rejected: true };
    if (amount >= 5_000) return { line: line(20, `Fixed ${money(amount)} (5,000 or more)`), rejected: false };
    if (amount >= 2_500) return { line: line(10, `Fixed ${money(amount)} (2,500 to 4,999)`), rejected: false };
    return { line: line(4, `Fixed ${money(amount)} (1,000 to 2,499)`), rejected: false };
  }
  if (op.budgetType === 'hourly' && amount !== null) {
    if (amount >= 75) return { line: line(20, `Up to ${money(amount)}/hr (75 or more)`), rejected: false };
    if (amount >= 50) return { line: line(12, `Up to ${money(amount)}/hr (50 to 74)`), rejected: false };
    if (amount >= 35) return { line: line(6, `Up to ${money(amount)}/hr (35 to 49)`), rejected: false };
    return { line: line(0, `Up to ${money(amount)}/hr (under 35)`), rejected: false };
  }
  return { line: line(6, 'Budget not stated'), rejected: false };
}

export function scoreClient(c: ClientSignals | null | undefined): BreakdownLine {
  const parts: string[] = []; let points = 0;
  if (c?.payment_verified === true) { points += 6; parts.push('payment verified 6'); }
  if (finite(c?.total_spent)) {
    if (c!.total_spent! >= 10_000) { points += 4; parts.push('spent 10K+ 4'); } else if (c!.total_spent! >= 1_000) { points += 2; parts.push('spent 1K+ 2'); }
  }
  if (finite(c?.hire_rate) && c!.hire_rate! >= 50) { points += 3; parts.push('hire rate 50%+ 3'); }
  if (finite(c?.reviews) && c!.reviews! >= 4.5) { points += 2; parts.push('reviews 4.5+ 2'); }
  const reason = parts.length ? parts.join(', ') : c ? 'No qualifying client signals' : 'No client data';
  return { factor: 'client_quality', points, max: 15, reason };
}

export function scoreSpeed(op: ScorableOpportunity, now: Date): BreakdownLine {
  let points = 0; const parts: string[] = [];
  const posted = op.postedAt ? new Date(op.postedAt) : null;
  if (!posted || Number.isNaN(posted.getTime())) { points += 4; parts.push('posted time unknown 4'); } else {
    const age = now.getTime() - posted.getTime();
    if (age < 2 * HOUR) { points += 8; parts.push('posted under 2 h ago 8'); } else if (age < 24 * HOUR) { points += 4; parts.push('posted under 24 h ago 4'); } else parts.push('posted 24 h+ ago 0');
  }
  const p = op.proposalsCount;
  if (!finite(p)) { points += 2.5; parts.push('proposals unknown 2.5'); } else if (p < 10) { points += 5; parts.push(`${p} proposals 5`); } else if (p < 20) { points += 2; parts.push(`${p} proposals 2`); } else parts.push(`${p} proposals 0`);
  return { factor: 'speed_competition', points, max: 15, reason: parts.join(', ') };
}

/** Score one opportunity against the active catalog and confirmed proof. Pure; never throws on missing data. */
export function scoreOpportunity(op: ScorableOpportunity, catalog: ReadonlyArray<ScoringService>, proof: ConfirmedProof, now: Date): OpportunityScore {
  const matches = matchServicesToOpportunity(
    { title: op.title, summary: op.description ?? null, requirements: op.skills ?? [] }, [...catalog],
  );
  const best = matches[0];
  const fit: BreakdownLine = {
    factor: 'service_fit', points: FIT_POINTS[best?.strength ?? 'none'], max: 35,
    reason: best ? `${best.strength} match: ${best.name} (${best.reason})`.slice(0, 200) : catalog.length ? 'No catalog service matches' : 'Catalog is empty',
  };

  const byId = new Map(catalog.map((s) => [s.id, s]));
  let proofLine: BreakdownLine = { factor: 'proof_ready', points: 0, max: 15, reason: best ? 'No confirmed case study or demo on a matched service' : 'No matched service' };
  for (const m of matches) {
    const cases = proof[m.id]?.length ?? 0;
    const demo = !!byId.get(m.id)?.demoUrl;
    const pts = (cases > 0 ? 10 : 0) + (demo ? 5 : 0);
    if (pts > proofLine.points) {
      proofLine = { factor: 'proof_ready', points: pts, max: 15, reason: `${m.name}: ${cases} confirmed case stud${cases === 1 ? 'y' : 'ies'}${demo ? ', demo link' : ', no demo'}` };
    }
  }

  const budget = scoreBudget(op);
  const breakdown = [fit, budget.line, scoreClient(op.client), proofLine, scoreSpeed(op, now)];
  const score = Math.max(0, Math.min(100, Math.round(breakdown.reduce((a, l) => a + l.points, 0))));
  const matchedServiceIds = matches.map((m) => m.id);
  const matchedCaseStudyIds = Array.from(new Set(matches.flatMap((m) => proof[m.id] ?? []))).sort();
  return { score, band: budget.rejected ? 'pass' : bandFor(score), rejected: budget.rejected, breakdown, matchedServiceIds, matchedCaseStudyIds };
}
