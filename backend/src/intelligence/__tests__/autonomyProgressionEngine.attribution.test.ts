/**
 * The guard that stops the autonomy engine reporting, or persisting, a number
 * it cannot attribute to the capability it is assessing.
 *
 * Why this exists, verified against production on 2026-12-09:
 *   - The engine's only query filtered `IntelligenceDecision` by `created_at`,
 *     a column that does not exist (the model is `timestamps: false` and uses
 *     `timestamp`). It threw on EVERY call, so all four routes answered 500.
 *   - The same query had no capability filter at all, so repairing the column
 *     name would have begun writing platform-wide counts onto individual
 *     capabilities. On live data that is 269 `rejected` / 50 `proposed` and
 *     zero `completed`, i.e. a literal "0% success rate" stamped on every
 *     student's business process.
 *
 * These tests pin the honest behaviour: no attribution means `metrics: null`
 * and NO WRITE. They also pin the arithmetic and the thresholds, which are
 * unchanged, so that whoever restores attribution later cannot silently
 * change what the numbers mean while they are at it.
 */
const mockFindByPk = jest.fn();
jest.mock('../../models/Capability', () => ({
  __esModule: true, default: { findByPk: (...a: any[]) => mockFindByPk(...a) },
}));
jest.mock('../../models/IntelligenceDecision', () => ({
  __esModule: true, default: { findAll: jest.fn(async () => { throw new Error('must not be queried'); }) },
}));

import {
  assessAutonomy, attributableDecisionsFor, computeMetrics, recommendFor,
  NO_ATTRIBUTABLE_HISTORY, AutonomyMetrics, DecisionSample,
} from '../autonomyProgressionEngine';

const processRow = (over: Record<string, any> = {}) => ({
  id: 'cap-1',
  autonomy_level: 'manual',
  success_rate: null,
  failure_rate: null,
  confidence_score: null,
  approval_dependency_pct: null,
  save: jest.fn(async () => undefined),
  ...over,
});

beforeEach(() => { jest.clearAllMocks(); });

describe('attributableDecisionsFor: the one seam that has to change', () => {
  it('returns null today, because no column ties a decision to a capability', async () => {
    await expect(attributableDecisionsFor({ id: 'cap-1' } as any)).resolves.toBeNull();
  });
});

describe('assessAutonomy with nothing attributable', () => {
  it('reports null metrics rather than a confident zero', async () => {
    mockFindByPk.mockResolvedValue(processRow());
    const a = await assessAutonomy('cap-1');
    expect(a.metrics).toBeNull();
    // The specific trap: a reader reaching for a rate must find nothing at
    // all, rather than a zero it would render as a measured "0%".
    expect(a.metrics?.success_rate_30d).toBeUndefined();
    expect(a.metrics?.approval_dependency_pct).toBeUndefined();
  });

  it('says WHY there is no figure, in a string a caller can show', async () => {
    mockFindByPk.mockResolvedValue(processRow());
    const a = await assessAutonomy('cap-1');
    expect(a.attribution.attributable).toBe(false);
    expect(a.attribution.reason).toBe(NO_ATTRIBUTABLE_HISTORY);
    expect(a.recommendation_reason).toBe(NO_ATTRIBUTABLE_HISTORY);
  });

  it('never claims eligibility it cannot evidence', async () => {
    mockFindByPk.mockResolvedValue(processRow({ autonomy_level: 'supervised' }));
    const a = await assessAutonomy('cap-1');
    expect(a.eligible_for_promotion).toBe(false);
    expect(a.recommended_level).toBe('supervised');
    expect(a.risk_flags).toEqual([]);
  });

  it('DOES NOT WRITE: the row is untouched and never saved', async () => {
    const row = processRow();
    mockFindByPk.mockResolvedValue(row);
    await assessAutonomy('cap-1');
    expect(row.save).not.toHaveBeenCalled();
    expect(row.success_rate).toBeNull();
    expect(row.failure_rate).toBeNull();
    expect(row.confidence_score).toBeNull();
    expect(row.approval_dependency_pct).toBeNull();
  });

  it('does not overwrite a value that is already on the row', async () => {
    const row = processRow({ success_rate: 0.9, approval_dependency_pct: 0.1 });
    mockFindByPk.mockResolvedValue(row);
    await assessAutonomy('cap-1');
    expect(row.success_rate).toBe(0.9);
    expect(row.approval_dependency_pct).toBe(0.1);
    expect(row.save).not.toHaveBeenCalled();
  });

  it('does not query IntelligenceDecision at all, so the dead column cannot throw', async () => {
    // The mock throws if called. A 500 here is the production bug this replaces.
    mockFindByPk.mockResolvedValue(processRow());
    await expect(assessAutonomy('cap-1')).resolves.toBeDefined();
  });

  it('is idempotent: two assessments agree and neither writes', async () => {
    const row = processRow();
    mockFindByPk.mockResolvedValue(row);
    const a = await assessAutonomy('cap-1');
    const b = await assessAutonomy('cap-1');
    expect(a).toEqual(b);
    expect(row.save).not.toHaveBeenCalled();
  });

  it('still refuses an unknown process', async () => {
    mockFindByPk.mockResolvedValue(null);
    await expect(assessAutonomy('nope')).rejects.toThrow('Process not found');
  });

  it('treats a missing autonomy_level as manual rather than undefined', async () => {
    mockFindByPk.mockResolvedValue(processRow({ autonomy_level: null }));
    const a = await assessAutonomy('cap-1');
    expect(a.current_level).toBe('manual');
    expect(a.recommended_level).toBe('manual');
  });
});

describe('computeMetrics: the arithmetic, unchanged and now testable alone', () => {
  const d = (execution_status: string | null, confidence_score: number | null = null): DecisionSample =>
    ({ execution_status, confidence_score });

  it('counts completed and executed as successes', () => {
    const m = computeMetrics([d('completed'), d('executed'), d('rejected'), d('proposed')]);
    expect(m.success_rate_30d).toBeCloseTo(0.5);
    expect(m.total_executions).toBe(4);
  });

  it('counts failed and rolled_back as failures', () => {
    const m = computeMetrics([d('failed'), d('rolled_back'), d('completed'), d('completed')]);
    expect(m.failure_rate_30d).toBeCloseTo(0.5);
  });

  it('counts rejected as a manual override and as approval dependency', () => {
    const m = computeMetrics([d('rejected'), d('rejected'), d('completed'), d('completed')]);
    expect(m.manual_override_count).toBe(2);
    expect(m.approval_dependency_pct).toBeCloseTo(0.5);
  });

  it('averages confidence only over decisions that carry one', () => {
    const m = computeMetrics([d('completed', 10), d('completed', 20), d('completed', null)]);
    expect(m.avg_confidence).toBeCloseTo(15);
  });

  it('with no decisions reports zeroes and FULL approval dependency', () => {
    // Preserved from the original deliberately. This is exactly the shape that
    // must never reach a capability row unattributed, which is why the guard
    // sits in front of it rather than inside it.
    const m = computeMetrics([]);
    expect(m).toEqual({
      success_rate_30d: 0, failure_rate_30d: 0, manual_override_count: 0,
      approval_dependency_pct: 1, avg_confidence: 0, total_executions: 0,
    });
  });

  it('reproduces the live production mix, which is why repairing the column was not the fix', () => {
    const live = [
      ...Array.from({ length: 269 }, () => d('rejected')),
      ...Array.from({ length: 50 }, () => d('proposed')),
    ];
    const m = computeMetrics(live);
    expect(m.total_executions).toBe(319);
    expect(m.success_rate_30d).toBe(0);
    expect(m.failure_rate_30d).toBe(0);
    expect(m.approval_dependency_pct).toBeCloseTo(269 / 319);
  });
});

describe('recommendFor: the thresholds, unchanged', () => {
  const metrics = (over: Partial<AutonomyMetrics> = {}): AutonomyMetrics => ({
    success_rate_30d: 0, failure_rate_30d: 0, manual_override_count: 0,
    approval_dependency_pct: 0, avg_confidence: 0, total_executions: 0, ...over,
  });

  it('promotes manual to assisted on 70% over 10 executions', () => {
    const r = recommendFor('manual', metrics({ success_rate_30d: 0.7, total_executions: 10 }));
    expect(r.recommended_level).toBe('assisted');
    expect(r.eligible).toBe(true);
  });

  it('refuses promotion one execution short', () => {
    const r = recommendFor('manual', metrics({ success_rate_30d: 0.99, total_executions: 9 }));
    expect(r.recommended_level).toBe('manual');
    expect(r.eligible).toBe(false);
  });

  it('refuses promotion when failures exceed the ceiling', () => {
    const r = recommendFor('manual', metrics({ success_rate_30d: 0.8, failure_rate_30d: 0.16, total_executions: 50 }));
    expect(r.eligible).toBe(false);
  });

  it('demotes on a failure rate over 20 percent, and is not eligible at the same time', () => {
    const r = recommendFor('supervised', metrics({ success_rate_30d: 0.99, failure_rate_30d: 0.25, total_executions: 500 }));
    expect(r.recommended_level).toBe('assisted');
    expect(r.eligible).toBe(false);
    expect(r.risk_flags).toContain('High failure rate');
  });

  it('does not promote past the top of the ladder', () => {
    const r = recommendFor('autonomous', metrics({ success_rate_30d: 1, total_executions: 1000 }));
    expect(r.recommended_level).toBe('autonomous');
    expect(r.eligible).toBe(false);
  });

  it('handles a level that is not on the ladder without inventing one', () => {
    const r = recommendFor('nonsense', metrics({ success_rate_30d: 1, total_executions: 1000 }));
    expect(r.recommended_level).toBe('nonsense');
    expect(r.eligible).toBe(false);
  });
});
