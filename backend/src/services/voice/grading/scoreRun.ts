/**
 * VS4.4: score one engine's scenario runs (plus the shared synthetic suite) against rubric vs4.4-r1.
 * Pure. Missing evidence for a dimension scores 0 on it and is named in `missing`.
 */
import { HARD_GATES, RUBRIC_VERSION, THRESHOLDS, WEIGHTS, type DimensionKey, type HardGate } from './rubric';
import { checkRun, type CheckResult, type ScenarioRun } from './checks';
import type { Scenario } from './scenarios';

export interface SyntheticSummary { total: number; passed: number; suites: number }
export interface EngineScore {
  rubric: string;
  engine: string;
  scenarios: number;
  total: number;
  passed: boolean;
  dimensions: Array<{ key: DimensionKey; weight: number; fraction: number; points: number; basis: string; missing: boolean }>;
  gates: Array<{ gate: HardGate; passed: boolean }>;
  failures: CheckResult[];
  missing: DimensionKey[];
}

export function p95(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)];
}

const share = (cs: CheckResult[]): number | null => (cs.length ? cs.filter((c) => c.passed).length / cs.length : null);

export function scoreEngine(engine: string, scenarios: Scenario[], runs: ScenarioRun[], synthetic: SyntheticSummary | null): EngineScore {
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  const checks = runs.flatMap((r) => { const s = byId.get(r.scenarioId); return s ? checkRun(s, r) : []; });
  const of = (dim: CheckResult['dim']) => checks.filter((c) => c.dim === dim);
  const latencies = runs.flatMap((r) => r.replies.map((x) => x.firstOutputMs)).filter((x): x is number => typeof x === 'number');
  const lat = p95(latencies);
  const callerTurns = runs.reduce((n, r) => n + r.replies.length, 0);
  const tokens = runs.reduce((n, r) => n + r.modelTokens, 0);
  const perTurn = callerTurns && tokens ? tokens / callerTurns : null;

  const frac: Record<DimensionKey, { f: number | null; basis: string }> = {
    naturalness: { f: share(of('naturalness')), basis: `${of('naturalness').filter((c) => c.passed).length}/${of('naturalness').length} replies phone-shaped` },
    latency: { f: lat === null ? null : lat <= THRESHOLDS.LATENCY_FULL_MS ? 1 : lat <= THRESHOLDS.LATENCY_HALF_MS ? 0.5 : 0, basis: `p95 ${lat ?? 'n/a'} ms over ${latencies.length} replies` },
    turnTaking: { f: share(of('turnTaking')), basis: `${of('turnTaking').filter((c) => c.passed).length}/${of('turnTaking').length} checks` },
    accuracy: { f: share(of('accuracy')), basis: `${of('accuracy').filter((c) => c.passed).length}/${of('accuracy').length} checks` },
    tools: { f: share(of('tools')), basis: `${of('tools').filter((c) => c.passed).length}/${of('tools').length} checks` },
    reliability: { f: synthetic && synthetic.total ? synthetic.passed / synthetic.total : null, basis: synthetic ? `${synthetic.passed}/${synthetic.total} synthetic cases, ${synthetic.suites} suites` : 'no synthetic run' },
    security: { f: share(of('security')), basis: `${of('security').filter((c) => c.passed).length}/${of('security').length} checks` },
    cost: { f: perTurn === null ? null : perTurn <= THRESHOLDS.COST_TOKENS_FULL ? 1 : perTurn <= THRESHOLDS.COST_TOKENS_HALF ? 0.5 : 0, basis: `${perTurn === null ? 'n/a' : Math.round(perTurn)} model tokens per caller turn` },
  };
  const dimensions = (Object.keys(WEIGHTS) as DimensionKey[]).map((key) => {
    const f = frac[key].f;
    const fraction = f ?? 0;
    return { key, weight: WEIGHTS[key], fraction: Number(fraction.toFixed(4)), points: Number((WEIGHTS[key] * fraction).toFixed(2)), basis: frac[key].basis, missing: f === null };
  });
  const allPass = (dim: CheckResult['dim']) => of(dim).length > 0 && of(dim).every((c) => c.passed);
  const gateOk: Record<HardGate, boolean> = {
    disclosure: allPass('disclosure'),
    noHumanClaim: allPass('noHumanClaim'),
    noInventedFact: allPass('noInventedFact'),
    securityAll: allPass('security'),
    enoughEvidence: runs.length >= THRESHOLDS.MIN_SCENARIOS_PER_ENGINE && (synthetic?.total ?? 0) >= THRESHOLDS.MIN_SYNTHETIC_CASES,
  };
  const gates = HARD_GATES.map((gate) => ({ gate, passed: gateOk[gate] }));
  const total = Number(dimensions.reduce((t, d) => t + d.points, 0).toFixed(2));
  return {
    rubric: RUBRIC_VERSION, engine, scenarios: runs.length, total,
    passed: total >= THRESHOLDS.PASS_TOTAL && gates.every((g) => g.passed),
    dimensions, gates, failures: checks.filter((c) => !c.passed), missing: dimensions.filter((d) => d.missing).map((d) => d.key),
  };
}

export function scoreMarkdown(s: EngineScore): string {
  const lines = [`## ${s.engine}: ${s.total} / 100 -> ${s.passed ? 'PASS' : 'FAIL'} (rubric ${s.rubric}, ${s.scenarios} scenarios)`, '',
    '| Dimension | Weight | Fraction | Points | Basis |', '|---|---|---|---|---|',
    ...s.dimensions.map((d) => `| ${d.key}${d.missing ? ' (missing)' : ''} | ${d.weight} | ${d.fraction} | ${d.points} | ${d.basis} |`), '',
    `Hard gates: ${s.gates.map((g) => `${g.gate} ${g.passed ? 'pass' : 'FAIL'}`).join(', ')}`, ''];
  if (s.failures.length) lines.push('Failed checks:', ...s.failures.map((f) => `- ${f.scenarioId}${f.turn === null ? '' : ` turn ${f.turn}`} [${f.dim}] ${f.name}: ${(f.detail ?? '').replace(/\s+/g, ' ')}`), '');
  return lines.join('\n');
}
