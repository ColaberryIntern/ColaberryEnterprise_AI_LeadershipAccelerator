import ExplorerJourneyDecision from '../../../models/ExplorerJourneyDecision';

/**
 * The Governor's decision behind one queued Explorer email, shaped for the approval screen.
 *
 * WHY THIS EXISTS. The reviewer is being asked to send a real message to a real learner, and
 * until now the screen showed them the bytes and three collapsed rows of what the brain passed.
 * It did not show WHY this person was chosen, what the alternative was, or what the system
 * passed over to get here. "Approve and send this message" is not a decision anyone can make
 * well from the copy alone, so the reasoning travels with it.
 *
 * WHAT IS DELIBERATELY NOT HERE. No learner name, no email address, no lead id: the screen
 * already shows the masked recipient and nothing here should widen that. `reason` is the
 * Governor's own machine-written string and carries state and campaign keys, never personal
 * detail. The candidate list is trimmed to the fields the screen renders, so a future column
 * on the decisions table cannot leak into an admin response by accident.
 *
 * READ ONLY. Nothing here writes, and loading it can never block or alter a send.
 */

/** One action the Governor weighed, as the screen shows it. */
export interface DecisionCandidate {
  action_type: string;
  campaign_key: string | null;
  priority_tier: number | null;
  intra_tier_score: number | null;
  rationale: string[];
  /** True for the action that was actually taken. */
  chosen: boolean;
}

/** One action that was available and deliberately not taken. */
export interface DecisionSuppressed {
  action_type: string;
  campaign_key: string | null;
  reason: string;
}

/** A library asset the decision attached, titles and types only. */
export interface DecisionAsset {
  title: string | null;
  asset_type: string | null;
  url: string | null;
}

export interface ExplorerDecisionContext {
  decision_id: string;
  decision_date: string;
  /** 'shadow' means the Governor recorded the decision without marking it executed. */
  mode: string;
  primary_state: string | null;
  overlays: string[];
  e_score: number | null;
  i_score: number | null;
  f_score: number | null;
  selected_action: string | null;
  /** The Governor's own one-line explanation, verbatim. */
  reason: string;
  candidates: DecisionCandidate[];
  suppressed: DecisionSuppressed[];
  assets: DecisionAsset[];
  /** Whether a model took part in the choice, and its stated reasoning when it did. */
  ai_involved: boolean;
  ai_rationale: string | null;
  ruleset_version: string;
  executed: boolean;
}

/** `explorer_growth:<decisionId>` is the only shape that carries a decision. */
export function decisionIdFromComposedBy(composedBy: string): string | null {
  const m = /^explorer_growth:([0-9a-fA-F-]{36})$/.exec(String(composedBy || '').trim());
  return m ? m[1] : null;
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/**
 * A recorded number, or null when there is none.
 *
 * The null and empty-string guards are not defensive noise. `Number(null)` is 0 and `Number('')`
 * is 0, so without them an UNRECORDED score arrives at the screen as a hard zero, and the panel
 * paints it amber as "no engagement signal" - stating as fact about the learner something that is
 * really an absence in the data. "Not recorded" and "zero" must not collapse into each other here.
 */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/**
 * The decision behind a queued row, or null when there is none.
 *
 * Null is a normal answer, not an error: a message composed by anything other than Explorer
 * Growth has no Governor decision, and a decision row can legitimately have been pruned. The
 * caller renders the rest of the screen either way.
 */
export async function loadExplorerDecisionContext(
  composedBy: string,
): Promise<ExplorerDecisionContext | null> {
  const id = decisionIdFromComposedBy(composedBy);
  if (!id) return null;

  const d = await ExplorerJourneyDecision.findByPk(id);
  if (!d) return null;

  const selected = d.selected_action ?? null;

  const candidates: DecisionCandidate[] = asArray<Record<string, unknown>>(d.candidate_actions).map((c) => ({
    action_type: String(c.action_type ?? ''),
    campaign_key: str(c.campaign_key),
    priority_tier: num(c.priority_tier),
    intra_tier_score: num(c.intra_tier_score),
    rationale: asArray<unknown>(c.rationale).map((r) => String(r)),
    chosen: selected != null && String(c.action_type ?? '') === String(selected),
  }));

  // A tie on action_type alone would mark two rows chosen, which would misreport what happened.
  // When more than one matches, keep the highest-priority (lowest tier, then highest score) and
  // demote the rest, so exactly one row can ever read as the action that was taken.
  const chosenIdx = candidates
    .map((c, i) => ({ c, i }))
    .filter((x) => x.c.chosen)
    .sort((a, b) =>
      (a.c.priority_tier ?? 1e9) - (b.c.priority_tier ?? 1e9)
      || (b.c.intra_tier_score ?? -1e9) - (a.c.intra_tier_score ?? -1e9));
  chosenIdx.slice(1).forEach((x) => { candidates[x.i].chosen = false; });

  const suppressed: DecisionSuppressed[] = asArray<Record<string, unknown>>(d.suppressed_actions).map((x) => ({
    action_type: String(x.action_type ?? ''),
    campaign_key: str(x.campaign_key),
    reason: String(x.reason ?? ''),
  }));

  const assets: DecisionAsset[] = asArray<Record<string, unknown>>(d.selected_content_assets).map((a) => ({
    title: str(a.title),
    asset_type: str(a.asset_type),
    url: str(a.url),
  }));

  return {
    decision_id: d.id,
    decision_date: d.decision_date,
    mode: String(d.mode),
    primary_state: d.primary_state ?? null,
    overlays: asArray<unknown>(d.overlays).map((o) => String(o)),
    e_score: num(d.e_score),
    i_score: num(d.i_score),
    f_score: num(d.f_score),
    selected_action: selected,
    reason: String(d.reason ?? ''),
    candidates,
    suppressed,
    assets,
    ai_involved: Boolean(d.ai_involved),
    ai_rationale: str(d.ai_rationale),
    ruleset_version: String(d.ruleset_version ?? ''),
    executed: Boolean(d.executed),
  };
}
