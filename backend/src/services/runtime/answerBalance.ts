/**
 * answerBalance — spread the correct answer evenly across option positions.
 *
 * WHY THIS EXISTS
 * The LLM that writes assessment questions has a position bias. Across the 220
 * questions cached before 2026-12-04 the key sat at option B 71% of the time
 * (distribution 0:21, 1:156, 2:34, 3:9). A student who answered B to everything
 * and knew nothing passed 18 of the 30 assessment cards, one of them at 10/10.
 *
 * That is not primarily a cheating story — when the key really is B 71% of the
 * time, a knowing student's answer sheet looks almost identical to a guesser's.
 * The damage is that the assessment lost its power to tell those two apart, for
 * every attempt already recorded.
 *
 * The stored questions were re-keyed in production on 2026-12-04 by the
 * algorithm below. This module is the other half: it makes the GENERATOR agree
 * with the data, so the next card written does not reintroduce the bias. Without
 * it the fix decays with every new card.
 *
 * WHY BALANCED ALLOCATION RATHER THAN A RANDOM SHUFFLE
 * Randomizing each key independently leaves the distribution to chance: on a
 * 10-question card one letter holds 5+ of the keys about 3% of the time, and the
 * failure is invisible. Allocating positions round-robin and then shuffling the
 * ALLOCATION gives a guarantee instead of a probability — no letter can hold
 * more than ceil(n/k) of the n keys. The shuffle keeps the order unpredictable;
 * the allocation keeps it even.
 *
 * MIXED-k CONTRACT
 * `k` is read from each question's OWN `options.length`. A card may legitimately
 * mix 4-option and 3-option questions (`normalizeQuestion` accepts any
 * `options.length >= 2`), so questions are GROUPED BY k and each group gets its
 * own round-robin allocation. The bound is then per group: a group of g
 * questions over k options puts at most ceil(g/k) keys on any one position.
 *
 * Grouping is not a tidiness choice, it is the bound. A single global
 * permutation reduced by each question's own k looks right and is not: two
 * same-k questions can draw targets that collide after the modulo (targets 1
 * and 3 both land on position 1 for a k=2 question). Measured on the shape
 * [4,6,3,3,3,4,3,3], that version broke the per-k bound on 9,407 of 20,000
 * seeds, and on a degenerate mixed-k evaluation it let a one-letter guesser
 * clear the 0.70 pass gate — the exact failure RI-15 exists to kill. The first
 * implementation of this module had that bug; it was caught in review before it
 * shipped.
 *
 * FAILURE MODE, DELIBERATE
 * A question whose shape is unusable — fewer than 2 options, or a correct_index
 * outside the options array — is returned UNTOUCHED rather than repaired or
 * dropped. Silently rewriting a malformed question would hide a generator bug
 * behind this module; returning it unchanged leaves it exactly as visible as it
 * was. Such a question is also excluded from the allocation, so it cannot skew
 * the positions handed to the valid ones.
 *
 * This module is PURE: no I/O, no clock, no global state. The only entropy is
 * the injected `rng`, which exists so the tests can be deterministic.
 */

export interface BalanceableQuestion {
  options: string[];
  correct_index: number;
}

/** Fisher-Yates, on a copy. Unbiased, and the only place entropy enters. */
function shuffled<T>(items: T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** True when the question can be re-keyed without corrupting it. */
function isBalanceable(q: BalanceableQuestion | null | undefined): boolean {
  if (!q || !Array.isArray(q.options) || q.options.length < 2) return false;
  return Number.isInteger(q.correct_index)
    && q.correct_index >= 0
    && q.correct_index < q.options.length;
}

/**
 * Re-key each question so the correct answers are spread across positions.
 *
 * The option SET of every question is preserved, because the move is a
 * transposition inside that question's own array: the option at the target
 * position and the option at `correct_index` swap places. `correct_index` then
 * names the target. So `options[correct_index]` is the SAME STRING before and
 * after — this function changes where the right answer sits, never what it is.
 *
 * Input is not mutated; each question is returned as a new object with a new
 * options array.
 */
export function balanceAnswerPositions<T extends BalanceableQuestion>(
  questions: T[],
  rng: () => number = Math.random,
): T[] {
  if (!Array.isArray(questions) || questions.length === 0) return questions;

  // Only well-formed questions take part in the allocation. An unusable one
  // must not consume a target slot and skew the spread for the rest.
  const eligible: number[] = [];
  questions.forEach((q, i) => { if (isBalanceable(q)) eligible.push(i); });
  if (!eligible.length) return questions.map((q) => q);

  // Group by option count. Each group is allocated independently, which is what
  // makes the per-group ceil(g/k) bound a guarantee rather than a hope.
  const groups = new Map<number, number[]>();
  eligible.forEach((qi) => {
    const k = questions[qi].options.length;
    const group = groups.get(k);
    if (group) group.push(qi); else groups.set(k, [qi]);
  });

  const out = questions.map((q) => q);
  groups.forEach((indices, k) => {
    // Round-robin positions across this group, then shuffle the allocation:
    // the residues of 0..g-1 mod k are maximally balanced, and shuffling a list
    // does not change its multiset, so the bound survives the shuffle while the
    // order stays unpredictable.
    const targets = shuffled(indices.map((_, n) => n % k), rng);
    indices.forEach((qi, n) => {
      const q = questions[qi];
      const target = targets[n];
      const options = q.options.slice();
      const ci = q.correct_index;
      // Transposition: the key's text moves to `target`, whatever was there
      // moves to where the key used to be. A no-op when target === ci.
      const moved = options[target];
      options[target] = options[ci];
      options[ci] = moved;
      out[qi] = { ...q, options, correct_index: target };
    });
  });

  return out;
}

/**
 * The most any single option position may hold, as a count, for n questions
 * over k options. Exported so a test can assert the bound rather than restate
 * the arithmetic and risk agreeing with a wrong implementation.
 */
export function maxKeysPerPosition(n: number, k: number): number {
  if (n <= 0 || k <= 0) return 0;
  return Math.ceil(n / k);
}
