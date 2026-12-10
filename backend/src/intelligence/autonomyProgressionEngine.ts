/**
 * Autonomy Progression Engine
 * Tracks process maturity and recommends autonomy level changes.
 *
 * WHY THIS FILE LOOKS LIKE IT IS MISSING SOMETHING
 * ------------------------------------------------
 * Until 2026-12-09 `assessAutonomy` gathered its metrics like this:
 *
 *     const decisions = await IntelligenceDecision.findAll({
 *       where: { created_at: { [Op.gte]: thirtyDaysAgo } } as any,
 *     });
 *
 * Two separate defects, both verified against production:
 *
 * 1. THE QUERY THREW ON EVERY CALL. `IntelligenceDecision` is declared
 *    `timestamps: false` and its time column is `timestamp`; there is no
 *    `created_at` column, and the `as any` cast hid that from the compiler.
 *    Production returned `SequelizeDatabaseError: column
 *    IntelligenceDecision.created_at does not exist` for every caller, so all
 *    four admin and participant routes answered 500. That is why no capability
 *    row has ever carried a value in these fields.
 *
 * 2. REPAIRING THE COLUMN NAME WOULD HAVE BEEN WORSE THAN THE CRASH. The query
 *    has no capability, project or agent filter, so it counts EVERY decision on
 *    the platform and writes that one number onto whichever capability was
 *    being assessed. On production data at the time of writing that is 319
 *    decisions, 269 `rejected` and 50 `proposed`, with zero `completed` or
 *    `executed`. A one-line column rename would therefore have begun stamping
 *    "0% success rate" onto every student's business process.
 *
 * The line above it, `const agentNames = process.linked_agents || []`, was
 * assigned and never read, which is the same gap stated in the code itself:
 * the engine had no way to attribute a run to a capability.
 *
 * WHAT CHANGED
 * ------------
 * The metric arithmetic and the promotion thresholds are untouched and still
 * tested; see `computeMetrics` and `recommendFor`. What is gated is the step
 * BEFORE them: `attributableDecisionsFor` must hand back run history that
 * genuinely belongs to this capability. Today nothing can, so it returns null,
 * `metrics` is null rather than a confident zero, and NOTHING IS PERSISTED.
 *
 * This is deliberate. `metrics: null` means "we do not know", which is a
 * different and more honest claim than `success_rate_30d: 0`.
 *
 * TO TURN THIS BACK ON, change ONE function: `attributableDecisionsFor`.
 * It needs a column that ties an `IntelligenceDecision` to a capability.
 * `Capability.linked_agents` is NOT that column: it is polymorphic, holding
 * agent FILE PATHS for brownfield-discovered capabilities and agent NAMES for
 * seeded ones, so a name join silently resolves to nothing for the brownfield
 * half. Read the hazard note on `computeMetrics` before trusting its output.
 */
import Capability from '../models/Capability';
import IntelligenceDecision from '../models/IntelligenceDecision';

/** One decision's fields, as the metric arithmetic needs them. */
export interface DecisionSample {
  execution_status: string | null;
  confidence_score: number | null;
}

export interface AutonomyMetrics {
  success_rate_30d: number;
  failure_rate_30d: number;
  manual_override_count: number;
  approval_dependency_pct: number;
  avg_confidence: number;
  total_executions: number;
}

export interface AutonomyAssessment {
  current_level: string;
  recommended_level: string;
  recommendation_reason: string;
  eligible_for_promotion: boolean;
  /**
   * NULL when no run history can be attributed to this capability.
   * Null is the honest answer and is never substituted with zeros; a reader
   * that renders a figure here must handle null as "not assessed".
   */
  metrics: AutonomyMetrics | null;
  /** Always present, so a caller can say WHY there is no figure. */
  attribution: { attributable: boolean; reason: string };
  risk_flags: string[];
}

const THRESHOLDS: Record<string, { success: number; failure: number; min_executions: number }> = {
  'manual_to_assisted': { success: 0.70, failure: 0.15, min_executions: 10 },
  'assisted_to_supervised': { success: 0.85, failure: 0.08, min_executions: 30 },
  'supervised_to_autonomous': { success: 0.95, failure: 0.03, min_executions: 100 },
};

const LEVELS = ['manual', 'assisted', 'supervised', 'autonomous'];

/**
 * The reason given when nothing can be attributed. Exported so a test and a
 * reader can assert on the same string rather than on a near-copy of it.
 */
export const NO_ATTRIBUTABLE_HISTORY =
  'No run history can be attributed to this capability, so no rate is reported. '
  + 'Decisions are not linked to a capability, and linked_agents cannot stand in for that link.';

/**
 * Run history that genuinely belongs to THIS capability.
 *
 * Returns null when the link does not exist, which today is always. It is a
 * function rather than a constant so that the shape of the eventual fix is
 * obvious and so the callers below need no change when it lands.
 *
 * `capability` is accepted and intentionally unused: the fix needs it, and
 * taking it now keeps the signature stable.
 */
export async function attributableDecisionsFor(
  capability: Pick<Capability, 'id'>,
): Promise<DecisionSample[] | null> {
  void capability;
  void IntelligenceDecision;
  return null;
}

/**
 * HAZARD, unresolved, and it must be settled before this is trusted:
 * `IntelligenceDecision.confidence_score` is an INTEGER column, while
 * `Capability.confidence_score` is a 0-1 float that every reader multiplies by
 * 100 to render a percentage. If the integer turns out to be 0-100, the
 * average computed here is already a percentage and rendering it would show
 * something like 5000%. No conversion is applied, because which scale the
 * column uses is not provable from the data today, and guessing would bake in
 * the same kind of unverified number this change exists to remove.
 */
export function computeMetrics(decisions: readonly DecisionSample[]): AutonomyMetrics {
  let successes = 0;
  let failures = 0;
  let overrides = 0;
  let totalConfidence = 0;
  let decisionCount = 0;

  for (const d of decisions) {
    const status = d.execution_status;
    if (status === 'completed' || status === 'executed') successes += 1;
    if (status === 'failed' || status === 'rolled_back') failures += 1;
    if (status === 'rejected') overrides += 1;
    if (d.confidence_score) { totalConfidence += d.confidence_score; decisionCount += 1; }
  }

  const total = decisions.length;
  return {
    success_rate_30d: total > 0 ? successes / total : 0,
    failure_rate_30d: total > 0 ? failures / total : 0,
    manual_override_count: overrides,
    approval_dependency_pct: total > 0 ? overrides / total : 1,
    avg_confidence: decisionCount > 0 ? totalConfidence / decisionCount : 0,
    total_executions: total,
  };
}

/** The promotion and demotion rules, as a pure function of the metrics. */
export function recommendFor(currentLevel: string, m: AutonomyMetrics): {
  recommended_level: string; reason: string; eligible: boolean; risk_flags: string[];
} {
  const currentIdx = LEVELS.indexOf(currentLevel);
  let recommended = currentLevel;
  let reason = 'Maintaining current level';
  let eligible = false;
  const riskFlags: string[] = [];

  if (currentIdx >= 0 && currentIdx < LEVELS.length - 1) {
    const nextLevel = LEVELS[currentIdx + 1];
    const threshold = THRESHOLDS[`${currentLevel}_to_${nextLevel}`];
    if (threshold
      && m.success_rate_30d >= threshold.success
      && m.failure_rate_30d <= threshold.failure
      && m.total_executions >= threshold.min_executions) {
      recommended = nextLevel as string;
      reason = `Success rate ${(m.success_rate_30d * 100).toFixed(0)}% exceeds `
        + `${(threshold.success * 100).toFixed(0)}% threshold with ${m.total_executions} executions`;
      eligible = true;
    }
  }

  if (m.failure_rate_30d > 0.20) {
    recommended = LEVELS[Math.max(0, currentIdx - 1)] as string;
    reason = `Failure rate ${(m.failure_rate_30d * 100).toFixed(0)}% exceeds 20% - recommend demotion`;
    eligible = false;
    riskFlags.push('High failure rate');
  }

  return { recommended_level: recommended, reason, eligible, risk_flags: riskFlags };
}

export async function assessAutonomy(processId: string): Promise<AutonomyAssessment> {
  const process = await Capability.findByPk(processId);
  if (!process) throw new Error('Process not found');

  const currentLevel = process.autonomy_level || 'manual';
  const decisions = await attributableDecisionsFor(process);

  // THE GUARD. With no attributable history there is no figure to report and
  // nothing to persist. The four columns are left exactly as they are, which
  // for every row in production means null.
  if (!decisions) {
    return {
      current_level: currentLevel,
      recommended_level: currentLevel,
      recommendation_reason: NO_ATTRIBUTABLE_HISTORY,
      eligible_for_promotion: false,
      metrics: null,
      attribution: { attributable: false, reason: NO_ATTRIBUTABLE_HISTORY },
      risk_flags: [],
    };
  }

  const metrics = computeMetrics(decisions);
  const rec = recommendFor(currentLevel, metrics);

  // Only reached with run history that belongs to this capability.
  process.success_rate = metrics.success_rate_30d;
  process.failure_rate = metrics.failure_rate_30d;
  process.confidence_score = metrics.avg_confidence;
  process.approval_dependency_pct = metrics.approval_dependency_pct;
  await process.save();

  return {
    current_level: currentLevel,
    recommended_level: rec.recommended_level,
    recommendation_reason: rec.reason,
    eligible_for_promotion: rec.eligible,
    metrics,
    attribution: { attributable: true, reason: `${metrics.total_executions} attributable decisions in the last 30 days` },
    risk_flags: rec.risk_flags,
  };
}

/**
 * `triggeredBy` is who actually made the change, and the caller must say.
 * This function has two callers, an admin route and a participant route, and
 * until 2026-09-15 it wrote `triggered_by: 'admin'` for both, so a student
 * adjusting their own process would have been recorded as an admin action.
 * There is no default on purpose: a caller that does not know who it is
 * acting for should not be writing provenance.
 */
export async function applyAutonomyChange(
  processId: string, newLevel: string, reason: string, triggeredBy: string,
): Promise<void> {
  const process = await Capability.findByPk(processId);
  if (!process) throw new Error('Process not found');
  if (!LEVELS.includes(newLevel)) throw new Error('Invalid autonomy level');
  const actor = typeof triggeredBy === 'string' ? triggeredBy.trim() : '';
  if (!actor) throw new Error('triggeredBy is required: autonomy history records who made the change');

  const history = process.autonomy_history || [];
  history.push({ from: process.autonomy_level, to: newLevel, reason, timestamp: new Date().toISOString(), triggered_by: actor });

  process.autonomy_level = newLevel;
  process.autonomy_history = history;
  await process.save();
}
