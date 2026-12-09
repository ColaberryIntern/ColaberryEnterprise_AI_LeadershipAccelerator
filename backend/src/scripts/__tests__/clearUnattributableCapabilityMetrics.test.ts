/**
 * The selection rule for the one-off metric clear.
 *
 * The subtle case is zero. The engine wrote a literal `0` (and `1` for
 * approval dependency) whenever it had NO evidence at all, so a stored 0 is
 * the unattributable case rather than an exception to it, and must be cleared
 * like any other value. A rule written with falsy checks would skip exactly
 * the rows most in need of clearing.
 */
import { populatedMetricFields, METRIC_FIELDS } from '../clearUnattributableCapabilityMetrics';

describe('populatedMetricFields', () => {
  it('finds nothing on a row that was never assessed', () => {
    expect(populatedMetricFields({
      success_rate: null, failure_rate: null, confidence_score: null, approval_dependency_pct: null,
    })).toEqual([]);
  });

  it('treats undefined the same as null', () => {
    expect(populatedMetricFields({})).toEqual([]);
  });

  it('DOES select a stored zero, which is the engine writing no evidence', () => {
    expect(populatedMetricFields({ success_rate: 0 })).toEqual(['success_rate']);
  });

  it('selects the exact no-evidence shape the engine produced', () => {
    // success 0, failure 0, confidence 0, approval 1 is what zero decisions produced.
    expect(populatedMetricFields({
      success_rate: 0, failure_rate: 0, confidence_score: 0, approval_dependency_pct: 1,
    }).sort()).toEqual([...METRIC_FIELDS].sort());
  });

  it('selects only the fields that carry a value, leaving the rest alone', () => {
    expect(populatedMetricFields({ success_rate: 0.9, confidence_score: null }))
      .toEqual(['success_rate']);
  });

  it('never reports a field outside the four it is allowed to clear', () => {
    const picked = populatedMetricFields({ success_rate: 1, autonomy_level: 'manual' } as any);
    expect(picked).toEqual(['success_rate']);
    for (const f of picked) expect(METRIC_FIELDS).toContain(f);
  });

  it('is idempotent: once cleared, a second pass finds nothing', () => {
    const row: any = { success_rate: 0.4, failure_rate: 0.1, confidence_score: 0, approval_dependency_pct: 1 };
    const first = populatedMetricFields(row);
    expect(first).toHaveLength(4);
    for (const f of first) row[f] = null;
    expect(populatedMetricFields(row)).toEqual([]);
  });

  it('guards the allow-list itself against growing by accident', () => {
    expect(METRIC_FIELDS).toEqual([
      'success_rate', 'failure_rate', 'confidence_score', 'approval_dependency_pct',
    ]);
  });
});
