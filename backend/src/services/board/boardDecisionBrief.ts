/**
 * The bid decision on the Tab Board (CC-20261201-4x3a, Ali 2026-12-02): "the brief on the newly incoming gov contracts
 * should be all the details about the contract needed to make the decision on whether to go for it ... help me move
 * towards making the decision when I open the brief", then "combine everything into one visual brief with summary and
 * ability to get into the details".
 *
 * So one Brief, two halves: this module is the DECISION half (should we bid: the AI's call and why, what they want, what
 * we would build, which capabilities we have / half have / lack, the questions to ask the buyer, value and dates); the
 * STATUS half (where the proposal is now) is boardGovBrief. A vetted bid shows only the decision; a contract shows both.
 *
 * Source: the saved AI vetting for the bid's newest ZIP (loadAiVettingView): it already holds the summary, the fit, the
 * buyer questions and the opportunity snapshot, so opening a Brief never calls a model and costs nothing.
 * Approvers only: the decision (verdict, gaps, value) is never shown to an intern.
 * Failure: a failed read gives a decision with hasVetting false and a plain note; the route still answers.
 */
/** One visible part of the bid score: what it measured, its 0-100 value, and its weight. Null value = no data, left out. */
export interface ScorePart { label: string; value: number | null; weight: number; detail: string }
export interface BidScore {
  /** 0-100, or null when nothing is known yet. */
  score: number | null;
  /** go (70+), look (50-69), pass (under 50). */
  band: 'go' | 'look' | 'pass' | null;
  bandLabel: string;
  /** Share of the weight we had data for, 0-100: how far to trust the number. */
  confidence: number;
  parts: ScorePart[];
}

export interface DecisionCapability { name: string; assessment: 'have' | 'partial' | 'new'; why: string }
export interface DecisionQuestion { question: string; about: string }

export interface DecisionBrief {
  /** The AI's call on the newest ZIP, or null when nothing has been vetted. */
  verdict: 'pursue' | 'pass' | 'inconclusive' | null;
  /** Should we go for it, as a score with its parts shown (advisory; the workspace's Decide step holds the full model). */
  bidScore: BidScore;
  /** The one-line answer shown first. */
  headline: string;
  reason: string | null;
  quote: string | null;
  coveragePct: number | null;
  fitScore: number | null;
  estimatedValue: number | null;
  /** Plain words for how sure the value is ("published ceiling", "estimate", "unverified"). */
  valueNote: string;
  category: string | null;
  whatTheyWant: string | null;
  whatWedBuild: string | null;
  counts: { have: number; partial: number; new: number };
  capabilities: DecisionCapability[];
  /** The ones to worry about: lacking first, then half-had. */
  risks: string[];
  questions: DecisionQuestion[];
  requirementsCount: number | null;
  hasVetting: boolean;
  /** What to do next to reach the decision. */
  nextSteps: string[];
  openUrl: string | null;
  sourceUrl: string | null;
}

const MAX_CAPS = 40, MAX_QUESTIONS = 15;
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const httpsOrNull = (u: unknown): string | null => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
const VALUE_NOTE: Record<string, string> = { published_ceiling: 'published ceiling', estimated: 'estimate' };
const ASSESS = new Set(['have', 'partial', 'new']);

const BANDS = { go: 'Go for it', look: 'Worth a closer look', pass: 'Probably pass' } as const;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * PURE. The board's bid score: four parts from the data we hold, weights summing to 100, a part with no data left out and
 * the rest re-weighted (so confidence says how much was known). The AI saying pass caps the score at 40. Assumption
 * logged (CC-20261201-4x3a): weights 45 capability match / 25 Opportunity Pulse fit / 15 time to respond / 15 gaps.
 */
export function bidScore(i: { coveragePct: number | null; fitScore: number | null; daysLeft: number | null;
  counts: { have: number; partial: number; new: number } | null; verdict: DecisionBrief['verdict'] }): BidScore {
  const totalCaps = i.counts ? i.counts.have + i.counts.partial + i.counts.new : 0;
  const parts: ScorePart[] = [
    { label: 'Capability match', weight: 45, value: i.coveragePct == null ? null : clamp(i.coveragePct),
      detail: i.coveragePct == null ? 'not vetted yet' : `${i.coveragePct}% of what the bid needs, we do` },
    { label: 'Opportunity Pulse fit', weight: 25, value: i.fitScore == null ? null : clamp(i.fitScore),
      detail: i.fitScore == null ? 'no fit score' : `fit ${i.fitScore} of 100` },
    { label: 'Time to respond', weight: 15, value: i.daysLeft == null ? null : clamp((Math.max(i.daysLeft, 0) / 14) * 100),
      detail: i.daysLeft == null ? 'close date unknown' : i.daysLeft < 0 ? 'already closed' : `${i.daysLeft} day${i.daysLeft === 1 ? '' : 's'} left (14+ scores full)` },
    { label: 'Gaps to cover', weight: 15, value: totalCaps === 0 ? null : clamp(100 - 25 * i.counts!.new - 8 * i.counts!.partial),
      detail: totalCaps === 0 ? 'no capability read yet' : `${i.counts!.new} lacking, ${i.counts!.partial} partly had` },
  ];
  const known = parts.filter((p) => p.value != null);
  const knownWeight = known.reduce((a, p) => a + p.weight, 0);
  if (knownWeight === 0) return { score: null, band: null, bandLabel: 'Not enough data yet', confidence: 0, parts };
  let score = clamp(known.reduce((a, p) => a + (p.value as number) * p.weight, 0) / knownWeight);
  if (i.verdict === 'pass') score = Math.min(score, 40);
  const band = score >= 70 ? 'go' : score >= 50 ? 'look' : 'pass';
  return { score, band, bandLabel: BANDS[band], confidence: knownWeight, parts };
}

/**
 * The saved vetting and feed records are JSON written by other services (gov_ai_vettings.fit_json / summary_json /
 * questions_json / opportunity_json, and the Opportunity Pulse feed), with no shared type. `any` is deliberate and bounded to
 * this alias: buildDecisionBrief checks the type of every field it reads (str, num, ASSESS, Array.isArray) before using it,
 * and its output is the strict DecisionBrief, validated again by the route's zod schema.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SavedJson = Record<string, any>;

export interface DecisionSources {
  /** loadAiVettingView's result, or null (no ZIP vetted yet, or the read failed). */
  view: SavedJson | null;
  /** The feed's own record for the bid, when known (fit, value, category, Bonfire link). */
  opportunity?: SavedJson | null;
  daysLeft: number | null;
  openUrl: string | null;
}

/** Pure. The decision half of the Brief. */
export function buildDecisionBrief(s: DecisionSources): DecisionBrief {
  const v = s.view ?? null;
  const opp = { ...(v?.opportunity ?? {}), ...(s.opportunity ?? {}) } as SavedJson;
  const verdict = v && ['pursue', 'pass', 'inconclusive'].includes(v.verdict) ? v.verdict as DecisionBrief['verdict'] : null;
  const rawCaps: SavedJson[] = Array.isArray(v?.fit?.capabilities) ? v!.fit.capabilities : [];
  const capabilities: DecisionCapability[] = rawCaps
    .filter((c) => ASSESS.has(c?.assessment) && str(c?.name, 160))
    .slice(0, MAX_CAPS)
    .map((c) => ({ name: str(c.name, 160)!, assessment: c.assessment, why: str(c.why, 280) ?? '' }));
  const counts = { have: 0, partial: 0, new: 0 };
  for (const c of capabilities) counts[c.assessment] += 1;
  const risks = [...capabilities.filter((c) => c.assessment === 'new').map((c) => `Lacking: ${c.name}`),
    ...capabilities.filter((c) => c.assessment === 'partial').map((c) => `Partly have: ${c.name}`)];
  const rawQs: SavedJson[] = Array.isArray(v?.questions?.questions) ? v!.questions.questions : [];
  const questions = rawQs.map((q) => ({ question: str(q?.question, 500), about: str(q?.ambiguity, 300) ?? '' }))
    .filter((q): q is DecisionQuestion => !!q.question).slice(0, MAX_QUESTIONS);
  const candidates = v?.extraction?.candidates;
  const coveragePct = num(v?.coveragePct);
  const hasVetting = !!v && v.status === 'completed';

  let headline: string;
  if (!v) headline = 'Not vetted yet: upload the solicitation ZIP so the AI can read it.';
  else if (!hasVetting) headline = 'The AI is still reading the ZIP. Check back shortly.';
  else if (verdict === 'pursue') headline = `AI recommends bidding${coveragePct != null ? `: ${coveragePct}% of the needed capabilities match` : ''}.`;
  else if (verdict === 'pass') headline = 'AI recommends passing on this one.';
  else headline = 'AI could not decide: read the solicitation yourself.';

  const nextSteps: string[] = [];
  if (!v) nextSteps.push('Download the ZIP from Bonfire and upload it to the workspace.');
  if (counts.new > 0) nextSteps.push(`Decide if we can cover the ${counts.new} capability gap${counts.new === 1 ? '' : 's'} (partner, hire or build).`);
  if (questions.length > 0) nextSteps.push(`Send the buyer the ${questions.length} clarifying question${questions.length === 1 ? '' : 's'} before the deadline.`);
  if (s.daysLeft != null && s.daysLeft <= 5) nextSteps.push(`Only ${Math.max(s.daysLeft, 0)} day${s.daysLeft === 1 ? '' : 's'} left: decide today.`);
  if (hasVetting) nextSteps.push('If bidding: approve it in the workspace, then assign the intern.');

  return {
    verdict, bidScore: bidScore({ coveragePct, fitScore: num(opp.fitScore), daysLeft: s.daysLeft, counts: capabilities.length ? counts : null, verdict }), headline, reason: str(v?.reason, 1500), quote: str(v?.quote, 800), coveragePct,
    fitScore: num(opp.fitScore), estimatedValue: num(opp.estimatedValue),
    valueNote: num(opp.estimatedValue) == null ? 'no value published' : (VALUE_NOTE[String(opp.valueBasis)] ?? 'unverified'),
    category: str(opp.category, 120),
    whatTheyWant: str(v?.summary?.whatTheyWant, 3000), whatWedBuild: str(v?.summary?.whatWedBuild, 3000),
    counts, capabilities, risks, questions,
    requirementsCount: Array.isArray(candidates) ? candidates.length : null,
    hasVetting, nextSteps, openUrl: s.openUrl, sourceUrl: httpsOrNull(opp.sourceUrl),
  };
}

function warn(source: string, err: unknown): void {
  console.warn(JSON.stringify({ level: 'warn', service: 'backend', event: 'board_decision_brief_source_failed',
    error_class: (err as Error)?.name ?? 'UnknownError', context: { source } }));
}

/** The saved vetting for a qualification key (gws:<id> or op:gov:<hex>), or null. Never throws. */
export async function loadVettingView(qualificationKey: string): Promise<SavedJson | null> {
  try {
    const { lookupGovContractsContainer } = await import('../../scripts/lib/factoryDemoContainer');
    const container = await lookupGovContractsContainer();
    if (!container) return null;
    const { loadAiVettingView } = await import('../factory/govAiVetting');
    return (await loadAiVettingView(container.tenant.id, qualificationKey)) as SavedJson | null;
  } catch (err) { warn('vetting_view', err); return null; }
}

/** A vetted bid's Brief: its queue card plus the decision. Null when the id is not a vetted bid right now. */
export async function loadVettedBrief(id: string): Promise<(import('./boardVettedBids').QueueVettedItem & { decision: DecisionBrief; rubric: import('./bidRubric').StoredRubric | null }) | null> {
  const { vettedBids } = await import('./boardVettedBids');
  const item = (await vettedBids()).find((b) => b.id === id);
  if (!item) return null;
  const view = await loadVettingView(`gws:${id}`);
  // 2026-12-03: the rubric the bid's tab wrote from the solicitation, when there is one (null otherwise; never throws).
  const { loadRubric } = await import('./bidRubric');
  return { ...item, rubric: await loadRubric(id), decision: buildDecisionBrief({ view, opportunity: { sourceUrl: item.sourceUrl, fitScore: item.fitScore, estimatedValue: item.estimatedValue, valueBasis: item.valueBasis, category: item.category }, daysLeft: item.daysLeft, openUrl: item.openUrl }) };
}
