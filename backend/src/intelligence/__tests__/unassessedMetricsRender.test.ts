/**
 * "Not assessed" must never render as "0%".
 *
 * Every capability row in production has null in all four metric columns,
 * because the only writer has never completed a run. The readers all used
 * `(value || 0) * 100`, so every admin panel and every generated Claude Code
 * prompt asserted 0% success, 0% confidence and 0% approval dependency as
 * measured fact. The prompt case is the worse one: it leaves this system and
 * becomes a premise in generated code and commit rationale.
 *
 * These pin the distinction that matters - null is unknown, 0 is measured.
 */
const mockFindByPk = jest.fn();
jest.mock('../../models/Capability', () => ({
  __esModule: true, default: { findByPk: (...a: any[]) => mockFindByPk(...a) },
}));
jest.mock('../agentEvolutionEngine', () => ({
  __esModule: true,
  analyzeProcessEvolution: jest.fn(async () => ({ recommendations: [], gaps: [] })),
}));

import { ratePct, generateImprovementPrompt } from '../promptGenerator';

const cap = (over: Record<string, any> = {}) => ({
  id: 'cap-1',
  name: 'Invoice intake',
  autonomy_level: 'manual',
  hitl_config: {},
  strength_scores: {},
  linked_agents: [],
  linked_backend_services: [],
  linked_frontend_components: [],
  success_rate: null,
  failure_rate: null,
  confidence_score: null,
  approval_dependency_pct: null,
  ...over,
});

beforeEach(() => { jest.clearAllMocks(); });

describe('ratePct', () => {
  it('says so plainly when there is no figure', () => {
    expect(ratePct(null)).toBe('not assessed');
    expect(ratePct(undefined)).toBe('not assessed');
  });

  it('does NOT turn an absent value into a zero', () => {
    expect(ratePct(null)).not.toContain('0');
    expect(ratePct(null)).not.toContain('%');
  });

  it('still renders a genuine measured zero as 0%, which is a different claim', () => {
    expect(ratePct(0)).toBe('0%');
  });

  it('renders ordinary rates as whole percentages', () => {
    expect(ratePct(1)).toBe('100%');
    expect(ratePct(0.5)).toBe('50%');
    expect(ratePct(0.843)).toBe('84%');
  });
});

describe('the generated prompts, which carry these figures out of the system', () => {
  it('an unassessed capability does not tell Claude Code it has a 0% success rate', async () => {
    mockFindByPk.mockResolvedValue(cap());
    const p = await generateImprovementPrompt('cap-1', 'autonomy_upgrade');
    expect(p.prompt_text).toContain('Success rate: not assessed');
    expect(p.prompt_text).not.toContain('Success rate: 0%');
    expect(p.prompt_text).toContain('do not claim an improvement you cannot measure');
  });

  it('an unassessed capability does not tell Claude Code it never needs approval', async () => {
    mockFindByPk.mockResolvedValue(cap());
    const p = await generateImprovementPrompt('cap-1', 'hitl_adjustment');
    expect(p.prompt_text).toContain('Approval dependency: not assessed');
    expect(p.prompt_text).not.toContain('Approval dependency: 0%');
  });

  it('a measured value still reaches the prompt unchanged', async () => {
    mockFindByPk.mockResolvedValue(cap({
      autonomy_level: 'assisted', success_rate: 0.84, failure_rate: 0.02, confidence_score: 0.7,
    }));
    const p = await generateImprovementPrompt('cap-1', 'autonomy_upgrade');
    expect(p.prompt_text).toContain('Success rate: 84%');
    expect(p.prompt_text).toContain('Failure rate: 2%');
    expect(p.prompt_text).toContain('Confidence: 70%');
  });

  it('a measured zero is still reported as zero, not hidden as unassessed', async () => {
    mockFindByPk.mockResolvedValue(cap({ success_rate: 0, failure_rate: 0, confidence_score: 0 }));
    const p = await generateImprovementPrompt('cap-1', 'autonomy_upgrade');
    expect(p.prompt_text).toContain('Success rate: 0%');
    expect(p.prompt_text).not.toContain('Success rate: not assessed');
  });
});
