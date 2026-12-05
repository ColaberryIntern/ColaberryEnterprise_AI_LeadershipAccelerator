/**
 * The three invariants that make balanceAnswerPositions safe to run on graded
 * content, plus the bound that makes it worth running at all.
 *
 * The first two matter more than the spread: a function that evens out the
 * answer positions but quietly changes WHICH option is correct would mis-grade
 * every student who takes the card. So the option set and the key's TEXT are
 * asserted before the distribution is.
 */
import { balanceAnswerPositions, maxKeysPerPosition } from '../answerBalance';

/** Deterministic rng so a failure is reproducible, not a once-a-week flake. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    // xorshift32 — good enough to shuffle with, and fully deterministic.
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

function card(n: number, k: number, keyAt: (i: number) => number = () => 1) {
  return Array.from({ length: n }, (_, i) => ({
    question: `Q${i}`,
    options: Array.from({ length: k }, (_, j) => `q${i}-opt${j}`),
    correct_index: keyAt(i) % k,
    explanation: '',
    competency: 'c',
  }));
}

const sorted = (xs: string[]) => xs.slice().sort();

describe('balanceAnswerPositions', () => {
  it('preserves each question\'s option SET — nothing added, dropped or edited', () => {
    const before = card(10, 4);
    const after = balanceAnswerPositions(before, seeded(1));
    expect(after).toHaveLength(before.length);
    after.forEach((q, i) => {
      expect(sorted(q.options)).toEqual(sorted(before[i].options));
      expect(q.options).toHaveLength(before[i].options.length);
    });
  });

  it('keeps the key pointing at the SAME TEXT, which is what stops mis-grading', () => {
    const before = card(10, 4, (i) => i);
    const after = balanceAnswerPositions(before, seeded(7));
    after.forEach((q, i) => {
      expect(q.options[q.correct_index]).toBe(before[i].options[before[i].correct_index]);
    });
  });

  it('does not mutate the input', () => {
    const before = card(6, 4);
    const snapshot = JSON.parse(JSON.stringify(before));
    balanceAnswerPositions(before, seeded(3));
    expect(before).toEqual(snapshot);
  });

  it('caps any single position at ceil(n/k) of the keys, for every seed', () => {
    const n = 10;
    const k = 4;
    const cap = maxKeysPerPosition(n, k);
    expect(cap).toBe(3);
    for (let seed = 1; seed <= 200; seed += 1) {
      const after = balanceAnswerPositions(card(n, k), seeded(seed));
      const counts = [0, 0, 0, 0];
      after.forEach((q) => { counts[q.correct_index] += 1; });
      expect(Math.max(...counts)).toBeLessThanOrEqual(cap);
    }
  });

  it('leaves no always-one-letter strategy able to pass, which was the actual bug', () => {
    // The pre-fix production state: 10/10 keyed to B passed a card outright.
    const PASS = 0.70;
    for (let seed = 1; seed <= 200; seed += 1) {
      const after = balanceAnswerPositions(card(10, 4), seeded(seed));
      for (let letter = 0; letter < 4; letter += 1) {
        const score = after.filter((q) => q.correct_index === letter).length / after.length;
        expect(score).toBeLessThan(PASS);
      }
    }
  });

  it('handles a MIXED-k card without producing an out-of-range index', () => {
    // normalizeQuestion accepts any options.length >= 2, so this is reachable.
    const before = [
      ...card(4, 4),
      ...card(3, 3),
      ...card(2, 2),
    ];
    const after = balanceAnswerPositions(before, seeded(11));
    after.forEach((q, i) => {
      expect(q.correct_index).toBeGreaterThanOrEqual(0);
      expect(q.correct_index).toBeLessThan(q.options.length);
      expect(q.options[q.correct_index]).toBe(before[i].options[before[i].correct_index]);
      expect(sorted(q.options)).toEqual(sorted(before[i].options));
    });
  });

  it('returns an unusable question UNTOUCHED instead of repairing it', () => {
    // Hiding a generator bug behind this module would be worse than the bug.
    const before: any[] = [
      { options: ['only-one'], correct_index: 0 },
      { options: ['a', 'b', 'c'], correct_index: 9 },
      { options: ['a', 'b', 'c', 'd'], correct_index: 1 },
    ];
    const after = balanceAnswerPositions(before, seeded(5));
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1]);
    expect(after[2].options[after[2].correct_index]).toBe('b');
  });

  it('an unusable question does not skew the spread of the valid ones', () => {
    const before: any[] = [
      { options: ['x'], correct_index: 0 },
      ...card(8, 4),
    ];
    const after = balanceAnswerPositions(before, seeded(13));
    const valid = after.slice(1);
    const counts = [0, 0, 0, 0];
    valid.forEach((q: any) => { counts[q.correct_index] += 1; });
    expect(Math.max(...counts)).toBeLessThanOrEqual(maxKeysPerPosition(8, 4));
  });

  it('survives the degenerate inputs: empty, single, two-option', () => {
    expect(balanceAnswerPositions([], seeded(1))).toEqual([]);

    const one = card(1, 4, () => 2);
    const afterOne = balanceAnswerPositions(one, seeded(1));
    expect(afterOne[0].options[afterOne[0].correct_index]).toBe(one[0].options[2]);

    const two = card(6, 2);
    const afterTwo = balanceAnswerPositions(two, seeded(9));
    const counts = [0, 0];
    afterTwo.forEach((q) => { counts[q.correct_index] += 1; });
    expect(Math.max(...counts)).toBeLessThanOrEqual(maxKeysPerPosition(6, 2));
    afterTwo.forEach((q, i) => {
      expect(q.options[q.correct_index]).toBe(two[i].options[two[i].correct_index]);
    });
  });

  it('holds the ceil(g/k) bound PER OPTION-COUNT GROUP on a mixed-k card', () => {
    // The first implementation of this module allocated one global permutation
    // and reduced it by each question's own k. That looks equivalent and is
    // not: two same-k questions can draw targets that collide after the
    // modulo. On this exact shape it broke the bound on 9,407 of 20,000 seeds,
    // and on a degenerate mixed-k evaluation it let a one-letter guesser clear
    // the 0.70 gate — the failure RI-15 exists to kill. Caught in review.
    const shape = [4, 6, 3, 3, 3, 4, 3, 3];
    for (let seed = 1; seed <= 500; seed += 1) {
      const before = shape.map((k, i) => ({
        options: Array.from({ length: k }, (_, j) => `q${i}-o${j}`),
        correct_index: 0,
      }));
      const after = balanceAnswerPositions(before, seeded(seed));

      const byK = new Map<number, number[]>();
      after.forEach((q) => {
        const k = q.options.length;
        const seen = byK.get(k) || [];
        seen.push(q.correct_index);
        byK.set(k, seen);
      });

      byK.forEach((positions, k) => {
        const counts = new Map<number, number>();
        positions.forEach((p) => counts.set(p, (counts.get(p) || 0) + 1));
        const max = Math.max(...counts.values());
        expect(max).toBeLessThanOrEqual(maxKeysPerPosition(positions.length, k));
      });
    }
  });

  it('a degenerate mixed-k EVALUATION cannot be swept by one letter', () => {
    // The graded path is the only one with a pass gate (evaluation, 0.70), so
    // it gets its own assertion on the worst shapes the generator could return.
    const PASS = 0.70;
    const shapes = [
      [4, 4, 4, 4, 4, 4, 3, 3, 3, 2],
      [4, 4, 4, 4, 4, 3, 3, 2, 2, 2],
      [2, 3, 2, 3, 2, 3, 2, 3, 2, 3],
    ];
    shapes.forEach((shape) => {
      for (let seed = 1; seed <= 300; seed += 1) {
        const before = shape.map((k, i) => ({
          options: Array.from({ length: k }, (_, j) => `q${i}-o${j}`),
          correct_index: 0,
        }));
        const after = balanceAnswerPositions(before, seeded(seed));
        for (let letter = 0; letter < 6; letter += 1) {
          const share = after.filter((q) => q.correct_index === letter).length / after.length;
          expect(share).toBeLessThan(PASS);
        }
      }
    });
  });

  it('the allocation is SHUFFLED, not a predictable A,B,C,D cycle', () => {
    // Without the Fisher-Yates shuffle every card keys A,B,C,D,A,B,C,D... —
    // which satisfies every bound above while being trivially guessable. The
    // docblock promises unpredictability, so something has to assert it or the
    // shuffle can be deleted silently.
    const orderings = new Set<string>();
    for (let seed = 1; seed <= 60; seed += 1) {
      const after = balanceAnswerPositions(card(12, 4), seeded(seed));
      orderings.add(after.map((q) => q.correct_index).join(''));
    }
    expect(orderings.size).toBeGreaterThan(1);
    // And the round-robin order itself must not be the output.
    expect(orderings.has('012301230123')).toBe(false);
  });

  it('actually MOVES keys — a no-op implementation must not pass this suite', () => {
    // Guards against the lazy "return questions" that satisfies every
    // invariant above while fixing nothing.
    const before = card(12, 4, () => 1); // every key at B, the real pre-fix shape
    const after = balanceAnswerPositions(before, seeded(21));
    const stillAtB = after.filter((q) => q.correct_index === 1).length;
    expect(stillAtB).toBeLessThan(before.length);
    expect(new Set(after.map((q) => q.correct_index)).size).toBeGreaterThan(1);
  });
});

describe('maxKeysPerPosition', () => {
  it('is ceil(n/k), and 0 for nonsense input', () => {
    expect(maxKeysPerPosition(10, 4)).toBe(3);
    expect(maxKeysPerPosition(8, 4)).toBe(2);
    expect(maxKeysPerPosition(5, 4)).toBe(2);
    expect(maxKeysPerPosition(0, 4)).toBe(0);
    expect(maxKeysPerPosition(10, 0)).toBe(0);
  });
});
