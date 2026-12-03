import { LIVE_BUILD_QUESTIONS, QUESTION_COUNT, composeLiveBuildIdea, liveBuildIntakeFields, offerEndsAt, winnerOf } from '../liveBuildQuestions';

describe('liveBuildQuestions', () => {
  it('has ten questions with four options each and no banned words', () => {
    expect(QUESTION_COUNT).toBe(10);
    for (const q of LIVE_BUILD_QUESTIONS) {
      expect(q.options).toHaveLength(4);
      for (const o of q.options) {
        expect(o).not.toMatch(/\bfree\b/i);
        expect(o).not.toMatch(/[–—]/);
      }
    }
  });

  it('winnerOf picks the most votes, ties go to the lower (sensible) option, empty picks 0', () => {
    expect(winnerOf([0, 0, 0, 0])).toBe(0);
    expect(winnerOf([1, 5, 2, 0])).toBe(1);
    expect(winnerOf([3, 3, 3, 3])).toBe(0);
    expect(winnerOf([0, 1, 9, 9])).toBe(2);
  });

  it('composeLiveBuildIdea writes one labelled line per question and falls back to option 0', () => {
    const idea = composeLiveBuildIdea([2, 1, 99, -1]);
    const lines = idea.split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[1]).toBe(`${LIVE_BUILD_QUESTIONS[0].label}: ${LIVE_BUILD_QUESTIONS[0].options[2]}`);
    expect(lines[3]).toContain(LIVE_BUILD_QUESTIONS[2].options[0]);
    expect(lines[4]).toContain(LIVE_BUILD_QUESTIONS[3].options[0]);
    expect(lines[10]).toContain(LIVE_BUILD_QUESTIONS[9].options[0]);
  });

  it('is deterministic (same input, same idea)', () => {
    expect(composeLiveBuildIdea([1, 2, 3])).toBe(composeLiveBuildIdea([1, 2, 3]));
  });

  it('offerEndsAt is 11:59:59 PM Central in winter (CST, UTC-6) and summer (CDT, UTC-5)', () => {
    expect(offerEndsAt('2026-12-03')).toBe('2026-12-04T05:59:59.000Z');
    expect(offerEndsAt('2026-07-01')).toBe('2026-07-02T04:59:59.000Z');
  });

  it('liveBuildIntakeFields takes users, tools and success from q2, q4 and q9, falling back to option 0', () => {
    const f = liveBuildIntakeFields([0, 2, 0, 1, 0, 0, 0, 0, 3]);
    expect(f.users).toBe(LIVE_BUILD_QUESTIONS[1].options[2]);
    expect(f.dataSources).toBe(LIVE_BUILD_QUESTIONS[3].options[1]);
    expect(f.doneDefinition).toBe(LIVE_BUILD_QUESTIONS[8].options[3]);
    expect(liveBuildIntakeFields([]).doneDefinition).toBe(LIVE_BUILD_QUESTIONS[8].options[0]);
  });
});
