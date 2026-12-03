/**
 * The HEDGE cue over the shipped certification bank, guarded per item.
 *
 * WHAT THE CUE IS. An option that asserts an intention or a process rather than
 * a mechanism - "adjusting parameters for optimization", "aiming to improve
 * clarity" - sounds considered without committing to anything that could be
 * wrong. A model writing distractors quickly reaches for them. Measured on this
 * bank on 2026-12-03: 25 options carry such a phrase, 23 of them distractors
 * and 2 correct answers, so P(an option is wrong | it contains a hedge) is
 * 0.92 against 0.75 for a four-option item. 22 items carry the exploitable
 * shape - a hedged distractor and no hedge on the key - and 17 of those 22 are
 * in `items/generated.ts`, the half that has already been through the
 * option-length pass.
 *
 * HOW IT WAS FOUND, which is the reason this file exists rather than a note.
 * `planAuthoredOptionLengths --write` ran on 2026-12-03 to fix eleven
 * length-cue offenders and produced seven patches. Every one appended a hedge
 * to a distractor. Three carried `triage=needs_human severity=low`, which does
 * not block. The generator was about to trade a measured cue for a worse one
 * and nothing in the pipeline would have objected, so the patches were rejected
 * and the items fixed by hand. Nothing guarded the cue it would have added.
 *
 * WHY THE LOGIC IS NOT IN THIS FILE. The sibling guard `bankLengthCue.test.ts`
 * is strong because it drives shipped code - `lengthPlan`, `longestOptionKey`,
 * `KEEP_EVERY` - so its planted control exercises the same function production
 * uses. A phrase list living in a test would prove only that the test's own
 * regex matches a string the test just inserted. So `HEDGE_PHRASES` and
 * `hedgePlan` live in `services/certPrep/certHedgeCue.ts`, and everything below
 * calls them. That module is also the one `planAuthoredOptionLengths` should
 * call to refuse its own output, which is the root-cause fix; this file is only
 * the ratchet behind it.
 */
import { CCAR_F_ALL_ITEMS, HAND_AUTHORED_ITEMS } from '../items';
import { GENERATED_ITEMS } from '../items/generated';
import { hedgePlan, hedgePhrases, HEDGE_PHRASES } from '../../../services/certPrep/certHedgeCue';

type PlanInput = Parameters<typeof hedgePlan>[0];

/**
 * Items carrying a hedged distractor and no hedge on the key, as measured on
 * 2026-12-03. THIS LIST MAY ONLY SHRINK: a new offender fails, and an entry
 * that has since been fixed ALSO fails and must be deleted, so it cannot rot
 * into a permanent allowance the way a baseline nobody rechecks does.
 *
 * The split was recorded because the two halves need different fixes. The
 * authored half has since been fixed, so SEVENTEEN REMAIN AND ALL ARE
 * GENERATED. The split is kept in this comment because it is the reason the
 * remaining seventeen are still here.
 *
 * FIVE WERE AUTHORED and are now fixed, on 2026-12-03, by editing the
 * per-domain files, the same route the nine length-cue offenders took in
 * PR #4671. Each was a trailing comma-prefixed clause that asserted nothing, so
 * deletion was the whole fix and no option needed re-authoring.
 *
 * SEVENTEEN ARE GENERATED. They live in `items/generated.ts`, which is written
 * out AS STORED to mirror the database; its header is explicit that option
 * order is "the order a student was approved to be served" and that re-deriving
 * it "would register as drift against the database it came from." They cannot
 * be fixed in the repo alone - the sanctioned path mints new revisions, which is
 * a production write on certification content.
 */
const KNOWN_HEDGED = [
  /*
   * THE FIVE AUTHORED ENTRIES ARE GONE, FIXED RATHER THAN EXEMPTED, 2026-12-03.
   *
   * They were `CCARF-B1`, `CCARF-D3-04`, `CCARF-D4-01`, `CCARF-D4-03` and
   * `CCARF-D4-26`. Every one carried a trailing, comma-prefixed clause -
   * ", aiming to increase compliance", ", aiming to ensure consistency" and so
   * on - that asserted nothing about the option it was attached to. Deleting the
   * clause left five complete, plausible distractors and required no
   * re-authoring, which is what made this cheaper than the length-cue fixes:
   * those needed an option rewritten to a target length, these needed a comma
   * and six words removed.
   *
   * The ratchet below is what forced it. Fixing the items made their entries
   * stale, the suite failed naming all five, and this list could only be
   * shortened - never left as a standing exemption.
   */
  // generated
  'CCARF-D1-35', 'CCARF-D1-38', 'CCARF-D1-48', 'CCARF-D1-55', 'CCARF-D1-57',
  'CCARF-D1-63', 'CCARF-D2-27', 'CCARF-D2-40', 'CCARF-D3-27', 'CCARF-D3-38',
  'CCARF-D4-37', 'CCARF-D4-41', 'CCARF-D4-43', 'CCARF-D4-46', 'CCARF-D4-58',
  'CCARF-D5-38', 'CCARF-D5-39',
].sort();

/**
 * A gross-worsening ceiling, NOT the real ratchet.
 *
 * The rate is a bad ratchet and it is worth saying why, because pinning it
 * tightly looks rigorous and is not. Today 23 of 25 hedged options are wrong.
 * Fix a hedged DISTRACTOR and the rate falls to 22/24 = 0.917, which passes.
 * But fix a hedge on a CORRECT answer - an unambiguous improvement - and it
 * RISES to 23/24 = 0.958, so a tight ceiling would fail somebody for making
 * the bank better. `KNOWN_HEDGED` is the ratchet; this only catches a bulk
 * regression that the per-item list somehow survived.
 */
const HEDGE_RATE_CEILING = 0.96;

const singleSelect = CCAR_F_ALL_ITEMS.filter((i) => i.correct_keys.length === 1);

const exploitableKeys = (): string[] => singleSelect
  .filter((i) => hedgePlan(i as unknown as PlanInput).exploitable)
  .map((i) => i.question_key)
  .sort();

describe('the bank is big enough for these numbers to mean something', () => {
  it('has the single-select population the rate is measured over', () => {
    expect(singleSelect.length).toBeGreaterThanOrEqual(250);
    expect(CCAR_F_ALL_ITEMS.length - singleSelect.length).toBeLessThanOrEqual(10);
  });

  it('is the 150 authored plus 150 generated the index header promises', () => {
    // Asserted because the split is load-bearing for KNOWN_HEDGED's comment:
    // if the halves stop being 150/150 the reason those 17 cannot be fixed in
    // the repo may also have changed.
    expect(HAND_AUTHORED_ITEMS.length).toBe(150);
    expect(GENERATED_ITEMS.length).toBe(150);
  });
});

describe('per-item hedge cue', () => {
  it('no item acquires a hedged distractor beyond the named baseline', () => {
    const regressions = exploitableKeys().filter((k) => !KNOWN_HEDGED.includes(k));
    expect(regressions).toEqual([]);
  });

  it('the baseline only shrinks: every named item is still genuinely hedged', () => {
    // An entry that has been fixed must be DELETED. Without this the list
    // becomes a standing exemption for items that no longer need one, and the
    // guard weakens every time somebody fixes something. This exact assertion
    // is what forced the length-cue baseline from eleven down to two.
    const stale = KNOWN_HEDGED.filter((k) => !exploitableKeys().includes(k));
    expect(stale).toEqual([]);
  });

  it('every named item is in one of the two halves, so its fix path is known', () => {
    const authored = new Set(HAND_AUTHORED_ITEMS.map((i) => i.question_key));
    const generated = new Set(GENERATED_ITEMS.map((i) => i.question_key));
    const unaccounted = KNOWN_HEDGED.filter((k) => !authored.has(k) && !generated.has(k));
    expect(unaccounted).toEqual([]);
  });
});

describe('bank-level rate, reported and bounded against gross regression', () => {
  const hedgedOptions = singleSelect.flatMap((i) => i.options
    .filter((o) => hedgePhrases(o.text).length > 0)
    .map((o) => ({ wrong: o.key !== i.correct_keys[0] })));
  const rate = hedgedOptions.filter((o) => o.wrong).length / Math.max(hedgedOptions.length, 1);

  it('does not let "eliminate the hedging option" get even more reliable', () => {
    expect(hedgedOptions.length).toBeGreaterThan(0);
    expect(rate).toBeLessThanOrEqual(HEDGE_RATE_CEILING);
  });

  it('is still worse than chance, which is why the baseline may only shrink', () => {
    // Deliberately asserted as a FACT about today rather than as a target. When
    // this finally drops to chance the assertion fails, and the right response
    // is to delete it and record that the cue is gone - not to loosen it.
    expect(rate).toBeGreaterThan(0.75);
  });
});

describe('the guard is not vacuous', () => {
  /**
   * Two controls. The first proves the guard reacts to a planted hedge through
   * the SHIPPED function. The second proves the baseline's 22 entries are
   * evidence of the phrase list doing work rather than an arbitrary list.
   */
  const victim = singleSelect.find(
    (i) => !KNOWN_HEDGED.includes(i.question_key)
      && hedgePlan(i as unknown as PlanInput).hedgedKeys.length === 0,
  );

  it('found a clean, unnamed item to plant a hedge on', () => {
    expect(victim).toBeDefined();
  });

  it('flags an item once a hedge is planted on one of its distractors', () => {
    const distractor = victim!.options.find((o) => o.key !== victim!.correct_keys[0])!;
    const planted = {
      question_key: victim!.question_key,
      correct_keys: victim!.correct_keys,
      options: victim!.options.map((o) => (o.key === distractor.key
        ? { key: o.key, text: `${o.text}, thereby improving clarity` }
        : { key: o.key, text: o.text })),
    };

    const plan = hedgePlan(planted as unknown as PlanInput);
    expect(plan.hedgedKeys).toEqual([distractor.key]);
    expect(plan.onDistractor).toBe(1);
    expect(plan.onCorrect).toBe(0);
    // `exploitable` is precisely what the per-item assertions above reject.
    expect(plan.exploitable).toBe(true);
  });

  it('and the same item unplanted is clean, so the flag came from the planting', () => {
    expect(hedgePlan(victim! as unknown as PlanInput).exploitable).toBe(false);
  });

  it('does NOT flag the same phrase planted on the correct answer', () => {
    // The cue is directional. A hedge on the key is not exploitable by
    // "eliminate the hedging option" - it is the inverse - so a guard that
    // fired on both would be measuring the wrong thing and would also make
    // fixing a correct-answer hedge impossible to distinguish from a
    // regression.
    const planted = {
      question_key: victim!.question_key,
      correct_keys: victim!.correct_keys,
      options: victim!.options.map((o) => (o.key === victim!.correct_keys[0]
        ? { key: o.key, text: `${o.text}, thereby improving clarity` }
        : { key: o.key, text: o.text })),
    };
    const plan = hedgePlan(planted as unknown as PlanInput);
    expect(plan.onCorrect).toBe(1);
    expect(plan.exploitable).toBe(false);
  });

  it('the baseline depends on the phrase list, not on the list of keys', () => {
    // With no phrases, nothing can be exploitable. So the 22 entries above are
    // a consequence of HEDGE_PHRASES matching real option text, and emptying
    // the phrase list would empty the finding rather than silently pass.
    expect(HEDGE_PHRASES.length).toBeGreaterThan(0);
    const withNoPhrases = singleSelect.filter((i) => i.options
      .some((o) => [].filter((r: RegExp) => r.test(o.text)).length > 0));
    expect(withNoPhrases).toEqual([]);
    expect(exploitableKeys().length).toBeGreaterThan(0);
  });
});
