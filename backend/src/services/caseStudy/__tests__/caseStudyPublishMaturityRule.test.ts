import { ruleMaturity, PUBLISHABLE_FROM, DEMONSTRATION_PUBLISHABLE_FROM } from '../caseStudyPublishMaturityRule';
import { Blockers } from '../caseStudyPublishRules';
import type { CaseStudyMaturity } from '../../sbp/caseStudyHypothesis';

function codes(f: { maturity: CaseStudyMaturity; openQuestions: number; via?: 'linked' | 'repository' } | null, opts?: { presentsAsDemonstration?: boolean }): string[] {
  const b = new Blockers();
  ruleMaturity(f, b, opts);
  return b.all().map((x) => x.code);
}

describe('ruleMaturity', () => {
  it('is a no-op when there is no foundation', () => {
    expect(codes(null)).toEqual([]);
    expect(codes(undefined as never)).toEqual([]);
  });

  it('blocks a capability demonstration under the default operational-result floor', () => {
    expect(codes({ maturity: 'capability_demonstration', openQuestions: 0 }))
      .toContain('maturity_below_operational_result');
  });

  it('allows operational_result and above under the default floor', () => {
    expect(codes({ maturity: PUBLISHABLE_FROM, openQuestions: 0 })).toEqual([]);
    expect(codes({ maturity: 'impact_case_study', openQuestions: 0 })).toEqual([]);
  });

  describe('when the record presents as a capability demonstration', () => {
    const asDemo = { presentsAsDemonstration: true };

    it('allows a capability_demonstration foundation', () => {
      expect(codes({ maturity: DEMONSTRATION_PUBLISHABLE_FROM, openQuestions: 0 }, asDemo)).toEqual([]);
    });

    it('still allows operational_result and above', () => {
      expect(codes({ maturity: 'operational_result', openQuestions: 0 }, asDemo)).toEqual([]);
    });

    it('still blocks a build_record (nothing demonstrated yet)', () => {
      expect(codes({ maturity: 'build_record', openQuestions: 0 }, asDemo))
        .toContain('maturity_below_operational_result');
    });

    it('still blocks a story_hypothesis', () => {
      expect(codes({ maturity: 'story_hypothesis', openQuestions: 0 }, asDemo))
        .toContain('maturity_below_operational_result');
    });

    it('does not relax the open-questions rule', () => {
      expect(codes({ maturity: 'capability_demonstration', openQuestions: 2 }, asDemo))
        .toContain('project_truth_has_open_questions');
    });
  });

  it('flags open questions independently of maturity', () => {
    expect(codes({ maturity: 'operational_result', openQuestions: 1 }))
      .toEqual(['project_truth_has_open_questions']);
  });
});
