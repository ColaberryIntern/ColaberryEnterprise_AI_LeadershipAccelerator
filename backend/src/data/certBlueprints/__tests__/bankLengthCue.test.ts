/**
 * The length cue, guarded PER ITEM rather than only per bank.
 *
 * WHAT THE CUE IS. If the correct option is reliably the longest of the four, a
 * candidate who reads nothing but option lengths scores well. The
 * `ccarFoundationsItems` header records the worst case this bank ever had: 19
 * of 20 items with the key as the longest option, where reading only lengths
 * would have returned 95%.
 *
 * WHAT ALREADY EXISTS, AND WHY IT IS NOT ENOUGH. `certBankRubric` has
 * `LENGTH_CUE_MAX = 0.6` and `certBankRubric.test.ts` genuinely runs
 * `auditBank` over `CCAR_F_ALL_ITEMS`, so a bank-level guard is real and does
 * cover the shipped bank. The problem is calibration, not absence. The bank
 * currently measures about 26% — essentially chance for a four-option item — so
 * there are roughly 34 percentage points of headroom beneath the cap. Around a
 * hundred items could acquire the cue before anything failed.
 *
 * That gap was found by planting a control: one authored item's correct option
 * was padded far longer than its distractors, and every real-bank suite still
 * passed. The control was behaving correctly; the conclusion "nothing guards
 * this" was wrong. A guard exists and is simply too loose to see one item, or
 * dozens.
 *
 * WHAT THIS FILE ADDS. Two things the 0.6 cap cannot express.
 *
 *   1. A PER-ITEM invariant. `lengthPlan` already decides, for one item,
 *      whether the key is longest and whether the key-salted hash blesses it.
 *      A non-null `target` means "this item still has an unfixed cue". Nothing
 *      asserted that over the bank, so a single regression was invisible.
 *
 *   2. A TWO-SIDED rate band. The 0.6 cap is one-sided, and a bank where the
 *      key is NEVER the longest is also exploitable — the longest option
 *      becomes a reliable thing to eliminate. `KEEP_EVERY = 3` exists for
 *      exactly this reason: a deliberate third keeps the key longest so the
 *      bank lands at chance rather than at zero. This asserts both ends.
 *
 * THE BASELINE IS A RATCHET, NOT AN EXEMPTION. Eleven authored items carry an
 * unfixed cue today. They are named below and the list may only ever shrink:
 * a new offender fails, and an entry that has since been fixed ALSO fails, so
 * the list cannot quietly rot into a permanent allowance. They are not fixed
 * here because fixing one means rewriting a distractor so it overtakes the key
 * without becoming arguable — authoring, done by `planAuthoredOptionLengths`
 * through a model in the backend container, reviewed as its own change. Eleven
 * silent content edits do not belong in a test-only PR.
 */
import { CCAR_F_ALL_ITEMS } from '../items';
import {
  lengthPlan, longestOptionKey, KEEP_EVERY,
} from '../../../services/certPrep/certOptionLength';

type PlanInput = Parameters<typeof lengthPlan>[0];

/**
 * Items whose key is the longest option WITHOUT the hash blessing it. This list
 * may only shrink. See the ratchet note above.
 *
 * Opened at eleven on 2026-12-03 and cut to two the same day. The nine authored
 * ones were fixed by extending the longest distractor; the ratchet's own
 * "baseline only shrinks" assertion is what forced them out of this list rather
 * than leaving them as a standing exemption.
 *
 * THE TWO THAT REMAIN ARE NOT AUTHORED. Both live in `items/generated.ts`, which
 * is written out AS STORED to mirror the database — its header is explicit that
 * option order is "the order a student was approved to be served" and that
 * re-deriving it "would register as drift against the database it came from."
 * So they cannot be fixed in the repo alone. The sanctioned path is
 * `balanceCertOptionLengths` minting new revisions, which is a production write
 * on certification content and needs a decision, not a test edit.
 */
const KNOWN_UNFIXED = [
  'CCARF-D4-54',
  'CCARF-D5-36',
].sort();

/**
 * Chance for a four-option item is 0.25. Below the floor the longest option is
 * a reliable thing to ELIMINATE; above the ceiling it is a reliable thing to
 * PICK. Both are the same defect pointing in opposite directions. The band is
 * deliberately much tighter than `certBankRubric`'s 0.6, which stays as the
 * outer backstop.
 */
const EXPLOITABLE_RATE_FLOOR = 0.15;
const EXPLOITABLE_RATE_CEILING = 0.4;

const len = (t: string | null | undefined): number => (t ?? '').trim().length;

const singleSelect = CCAR_F_ALL_ITEMS.filter((i) => i.correct_keys.length === 1);

/** True when exactly one option is longest, so "the longest" is well defined. */
const hasUniqueLongest = (item: { options: { key: string; text: string }[] }): boolean => {
  const lens = item.options.map((o) => len(o.text)).sort((a, b) => b - a);
  return lens.length > 1 && lens[0] > lens[1];
};

const unfixedKeys = (): string[] => singleSelect
  .filter((i) => lengthPlan(i as unknown as PlanInput).target !== null)
  .map((i) => i.question_key)
  .sort();

describe('the bank is big enough for these numbers to mean something', () => {
  it('has the single-select population the rate is measured over', () => {
    // Three items are deliberately multi-select (A2, B3, D3); "the longest
    // option" has no single answer to compare against when two are right.
    expect(singleSelect.length).toBeGreaterThanOrEqual(250);
    expect(CCAR_F_ALL_ITEMS.length - singleSelect.length).toBeLessThanOrEqual(10);
  });
});

describe('per-item length cue — the check the 0.6 bank cap cannot make', () => {
  it('no item acquires an unfixed cue beyond the named baseline', () => {
    const regressions = unfixedKeys().filter((k) => !KNOWN_UNFIXED.includes(k));
    expect(regressions).toEqual([]);
  });

  it('the baseline only shrinks: every named item is still genuinely unfixed', () => {
    // An entry that has since been fixed must be DELETED from the list. Without
    // this, the baseline silently becomes a permanent exemption for items that
    // no longer need one, and the guard weakens every time someone fixes
    // something.
    const stale = KNOWN_UNFIXED.filter((k) => !unfixedKeys().includes(k));
    expect(stale).toEqual([]);
  });

  it('every item whose key IS the longest is one the hash blessed, or named', () => {
    const unblessed = singleSelect
      .filter((i) => {
        const p = lengthPlan(i as unknown as PlanInput);
        return p.keyIsLongest && !p.keep;
      })
      .map((i) => i.question_key)
      .filter((k) => !KNOWN_UNFIXED.includes(k));
    expect(unblessed).toEqual([]);
  });
});

describe('bank-level rate, bounded on BOTH sides', () => {
  const withUnique = singleSelect.filter((i) => hasUniqueLongest(i));
  const keyIsLongest = withUnique.filter(
    (i) => longestOptionKey(i as unknown as PlanInput) === i.correct_keys[0],
  );
  const rate = keyIsLongest.length / withUnique.length;

  it('does not let "pick the longest" pay better than chance', () => {
    expect(rate).toBeLessThan(EXPLOITABLE_RATE_CEILING);
  });

  it('does not let "eliminate the longest" pay either — zero is also a cue', () => {
    expect(rate).toBeGreaterThan(EXPLOITABLE_RATE_FLOOR);
  });

  it('keeps a real share of keys longest, which is what KEEP_EVERY is for', () => {
    const keeps = singleSelect.filter((i) => lengthPlan(i as unknown as PlanInput).keep);
    // The hash blesses roughly one item in KEEP_EVERY. Asserted loosely, since
    // it is a hash over real keys and not a quota.
    expect(keeps.length / singleSelect.length).toBeGreaterThan(1 / KEEP_EVERY - 0.12);
    expect(keeps.length / singleSelect.length).toBeLessThan(1 / KEEP_EVERY + 0.12);
  });
});

describe('the guard is not vacuous — it catches a planted cue', () => {
  /**
   * A guard that cannot fail proves nothing, and this one is measuring a
   * property of data rather than of code, so it is exactly the kind that can
   * quietly stop looking. These two assertions are the control, run on every
   * CI pass instead of by hand once.
   */
  const victim = singleSelect.find(
    (i) => !KNOWN_UNFIXED.includes(i.question_key)
      && !lengthPlan(i as unknown as PlanInput).keep,
  );

  it('found an unblessed item to plant the cue on', () => {
    expect(victim).toBeDefined();
  });

  it('flags an item whose key is padded past every distractor', () => {
    const padded = {
      question_key: victim!.question_key,
      correct_keys: victim!.correct_keys,
      options: victim!.options.map((o) => (o.key === victim!.correct_keys[0]
        ? { key: o.key, text: `${o.text}${' and a great deal of additional padding'.repeat(4)}` }
        : { key: o.key, text: o.text })),
    };

    expect(lengthPlan(padded as unknown as PlanInput).keyIsLongest).toBe(true);
    // target non-null is precisely what the per-item assertions above reject.
    expect(lengthPlan(padded as unknown as PlanInput).target).not.toBeNull();
  });

  it('and the same item unpadded is clean, so the flag came from the padding', () => {
    expect(lengthPlan(victim! as unknown as PlanInput).target).toBeNull();
  });
});
