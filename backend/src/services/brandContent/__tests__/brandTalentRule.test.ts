import { checkContent, type ContentUnderReview } from '../../content/brandGovernance';
import { buildSeedPlan } from '../brandContentSeedPlan';
import { TRAINING_AS_TALENT_RULE } from '../brandContentRules';
import { TALENT_OFFERS, TALENT_PATTERN } from '../talentRule';
import cases from './fixtures/talentCases.json';

/**
 * BE7.6: the two-signal talent check. Run through the real governance engine with the brand's seeded rules, the same
 * path every brand post takes, so a pattern that compiles differently there fails here.
 */

const RULES = { ...buildSeedPlan().rules, version: 1 };
const post = (body: string): ContentUnderReview => ({ body, disclosure: '', links: [], isPaid: false, aiGenerated: false, hasOffer: false, kinds: [] });
const talentBlocks = (body: string): boolean =>
  checkContent(post(body), RULES).violations.some((v) => v.ruleId === 'bce-training-not-talent' && v.severity === 'block');

type Case = [string, string];
const pitches = (set: Case[]) => set.filter(([label]) => label === 'B').map(([, text]) => text);
const learner = (set: Case[]) => set.filter(([label]) => label === 'A').map(([, text]) => text);

describe('the two-signal talent check', () => {
  it('is the seeded rule, and compiles the way the engine compiles it', () => {
    expect(TRAINING_AS_TALENT_RULE.pattern).toBe(TALENT_PATTERN);
    expect(() => new RegExp(TALENT_PATTERN, 'i')).not.toThrow();
    for (const part of TALENT_OFFERS) expect(() => new RegExp(part, 'i')).not.toThrow();
    expect(RULES.prohibitedClaims.map((c) => c.id)).toContain('bce-training-not-talent');
  });

  describe.each([['the grader set', cases.dev as Case[]], ['the held-out set', cases.heldout as Case[]]])('%s', (_name, set) => {
    it.each(pitches(set))('blocks: %s', (text) => expect(talentBlocks(text)).toBe(true));
    it.each(learner(set))('allows: %s', (text) => expect(talentBlocks(text)).toBe(false));
  });

  it('needs the post to be about our people: the hiring market in general is not a pitch', () => {
    expect(talentBlocks('Companies are hiring AI engineers ready to start immediately, and the market is tight.')).toBe(false);
    expect(talentBlocks('Hire our graduates.')).toBe(true);
  });

  it('reads the offer within one sentence, and a negation in that sentence cancels it', () => {
    expect(talentBlocks('Colaberry Training\n\nWe have engineers ready for your team.')).toBe(true);
    expect(talentBlocks('Colaberry Training is not a staffing partner. We teach you to build.')).toBe(false);
    expect(talentBlocks("We don't send you engineers. Colaberry Training teaches yours.")).toBe(false);
    expect(talentBlocks('Colaberry Training is your staffing partner for AI.')).toBe(true);
  });

  it('"your team\'s questions" is help for the team, not people for the team', () => {
    expect(talentBlocks("Colaberry Training has engineers available for your team's questions in every lab.")).toBe(false);
    expect(talentBlocks('Colaberry Training has engineers available for your team.')).toBe(true);
  });

  it('a customer that is a staffing agency is not us calling ourselves one', () => {
    expect(talentBlocks('Colaberry Training students built a screening agent for a recruiting firm.')).toBe(false);
  });

  it('stays fast on a pathological post, far past LinkedIn\'s 4,086 characters', () => {
    const worst = [
      `Colaberry Training ${'engineers analysts graduates ready '.repeat(750)}`,
      `Colaberry Training. ${'Engineers are great. '.repeat(4000)}`,
      `Colaberry Training ${'engineers, '.repeat(3000)}done`,
    ];
    for (const text of worst) {
      const start = Date.now();
      talentBlocks(text);
      expect(Date.now() - start).toBeLessThan(500);
    }
  });
});
