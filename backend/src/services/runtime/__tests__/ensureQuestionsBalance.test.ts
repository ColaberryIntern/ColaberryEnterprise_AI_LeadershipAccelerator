/**
 * ensureQuestions() — the two properties that matter for RI-15.
 *
 * 1. A NEWLY GENERATED card gets its answers balanced before they are cached.
 *    Without this the generator's position bias (the key at option B 71% of the
 *    time across the 220 questions cached before 2026-12-04) comes straight
 *    back with the next card written.
 *
 * 2. A card whose questions are ALREADY CACHED is returned byte-identical and
 *    is never written to. This is the half that protects students: submit-time
 *    scoring calls ensureQuestions() again and grades the stored
 *    `selected_index` against whatever `correct_index` says then, so re-keying a
 *    card a student has open would mis-grade them.
 *
 * The LLM call is mocked at `getInstrumentedOpenAI`, so this suite asserts the
 * wiring inside ensureQuestions, not the model's output.
 */

const createMock = jest.fn();

jest.mock('../../openaiInstrumented', () => ({
  getInstrumentedOpenAI: () => ({ chat: { completions: { create: createMock } } }),
}));
jest.mock('../../timeline/blueprintContext', () => ({
  getBlueprintContext: jest.fn().mockResolvedValue(null),
}));
jest.mock('../../timeline/typeRegistry', () => ({
  resolve: () => ({ competencies: ['mcp_server', 'architecture'] }),
}));
// T2's review step reads the week's sibling cards. Stubbed to empty here so this
// suite exercises balancing alone and does not emit connection-failure warnings
// from a DB it was never meant to reach. (Starts from the real model: a bare
// stub breaks models/index.ts, which calls TimelineCard.hasMany() at import.)
jest.mock('../../../models/TimelineCard', () => {
  const actual = jest.requireActual('../../../models/TimelineCard');
  const model = actual.default || actual;
  model.findAll = async () => [];
  return { ...actual, __esModule: true, default: model };
});

import { ensureQuestions, scoreResponses } from '../assessmentService';

/** Five questions, every key at option B — the real pre-fix shape. */
function biasedPayload(n: number) {
  const questions = Array.from({ length: n }, (_, i) => ({
    question: `Question ${i}?`,
    options: [`a${i}`, `CORRECT${i}`, `c${i}`, `d${i}`],
    correct_index: 1,
    explanation: 'because',
    competency: 'mcp_server',
  }));
  return { choices: [{ message: { content: JSON.stringify({ questions }) } }] };
}

function fakeCard(metadata: any) {
  return {
    id: 'card-1',
    type: 'knowledge_check',
    program_id: 'p1',
    week: 5,
    metadata,
    update: jest.fn().mockImplementation(function (this: any, patch: any) {
      Object.assign(this, patch);
      return Promise.resolve(this);
    }),
  };
}

beforeEach(() => {
  createMock.mockReset();
});

describe('ensureQuestions — generation path', () => {
  it('balances the generated questions BEFORE caching them', async () => {
    createMock.mockResolvedValue(biasedPayload(5));
    const card = fakeCard({ authored: true });

    const got = await ensureQuestions(card);

    expect(got).toHaveLength(5);
    // The generator keyed every answer to B. After balancing, they cannot all
    // still be at B — that is the whole point of the change.
    const positions = got.map((q) => q.correct_index);
    expect(new Set(positions).size).toBeGreaterThan(1);
    expect(positions.filter((p) => p === 1).length).toBeLessThan(5);

    // ...and the key still names the same TEXT it named before.
    got.forEach((q, i) => {
      expect(q.options[q.correct_index]).toBe(`CORRECT${i}`);
      expect(q.options.slice().sort()).toEqual([`a${i}`, `CORRECT${i}`, `c${i}`, `d${i}`].sort());
    });

    // What was cached is what was returned — balanced, not the raw generation.
    expect(card.update).toHaveBeenCalledTimes(1);
    const cached = (card.update as jest.Mock).mock.calls[0][0].metadata.assessment.questions;
    expect(cached).toEqual(got);
    expect((card.update as jest.Mock).mock.calls[0][0].metadata.assessment.generated_at)
      .toEqual(expect.any(String));
  });

  it('scores correctly against the balanced key, end to end', async () => {
    // A student picking the right TEXT must be marked right, whatever position
    // the balancing moved it to. This is the mis-grading guard.
    createMock.mockResolvedValue(biasedPayload(5));
    const card = fakeCard({});
    const qs = await ensureQuestions(card);

    const perfect = scoreResponses(qs, qs.map((q, i) => ({
      index: i,
      selected_index: q.options.indexOf(`CORRECT${i}`),
    })));
    expect(perfect.score).toBe(1);

    // And an always-B strategy no longer sweeps the card.
    const allB = scoreResponses(qs, qs.map((_, i) => ({ index: i, selected_index: 1 })));
    expect(allB.score).toBeLessThan(1);
  });

  it('preserves metadata siblings when it writes the cache', async () => {
    createMock.mockResolvedValue(biasedPayload(5));
    const card = fakeCard({ authored: true, image: 'https://example.com/a.jpg' });
    await ensureQuestions(card);
    const written = (card.update as jest.Mock).mock.calls[0][0].metadata;
    expect(written.authored).toBe(true);
    expect(written.image).toBe('https://example.com/a.jpg');
  });
});

describe('ensureQuestions — cached path (the student-safety half)', () => {
  const cachedQuestions = [
    { question: 'q0', options: ['w', 'x', 'y', 'z'], correct_index: 1, explanation: 'e', competency: 'mcp_server' },
    { question: 'q1', options: ['w', 'x', 'y', 'z'], correct_index: 1, explanation: 'e', competency: 'mcp_server' },
    { question: 'q2', options: ['w', 'x', 'y', 'z'], correct_index: 1, explanation: 'e', competency: 'mcp_server' },
  ];

  it('returns cached questions BYTE-IDENTICAL and never re-keys them', async () => {
    const card = fakeCard({
      assessment: {
        questions: cachedQuestions,
        generated_at: '2026-10-01T00:00:00.000Z',
        rekeyed_at: '2026-12-04T00:00:00.000Z',
      },
    });
    const before = JSON.parse(JSON.stringify(cachedQuestions));

    const got = await ensureQuestions(card);

    expect(got).toEqual(before);
    // Every key is exactly where it was — including all three at index 1, which
    // the balancer would have spread had it run. That it did NOT run here is
    // the assertion.
    expect(got.map((q) => q.correct_index)).toEqual([1, 1, 1]);
  });

  it('writes nothing and calls no model on the cached path', async () => {
    const card = fakeCard({ assessment: { questions: cachedQuestions, generated_at: 'x' } });
    await ensureQuestions(card);
    expect(card.update).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('a card re-keyed in production keeps its rekeyed_at and questions_pre_rekey', async () => {
    const card = fakeCard({
      assessment: {
        questions: cachedQuestions,
        generated_at: 'x',
        rekeyed_at: '2026-12-04T00:00:00.000Z',
        questions_pre_rekey: [{ question: 'old', options: ['a', 'b'], correct_index: 0, explanation: '', competency: null }],
      },
    });
    await ensureQuestions(card);
    expect(card.update).not.toHaveBeenCalled();
    expect(card.metadata.assessment.rekeyed_at).toBe('2026-12-04T00:00:00.000Z');
    expect(card.metadata.assessment.questions_pre_rekey).toHaveLength(1);
  });

  it('an EMPTY cached array falls through to generation rather than serving nothing', async () => {
    createMock.mockResolvedValue(biasedPayload(5));
    const card = fakeCard({ assessment: { questions: [], generated_at: 'x' } });
    const got = await ensureQuestions(card);
    expect(got).toHaveLength(5);
    expect(card.update).toHaveBeenCalledTimes(1);
  });
});
