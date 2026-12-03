import { RubricItem } from './certQuestionRubric';

/**
 * certHedgeCue - where a VACUOUS HEDGE is allowed to sit.
 *
 * WHY THIS EXISTS, AND WHY IT IS NOT THE LENGTH CUE AGAIN. `certOptionLength`
 * governs how long an option may be. This governs a different tell in the same
 * family: an option that asserts an INTENTION or a PROCESS rather than a
 * mechanism. "Adjusting parameters for optimization" names no parameter and no
 * objective; "aiming to improve clarity" commits to nothing that could be
 * wrong. A model writing distractors quickly reaches for them, because they
 * sound like an answer without having to be one.
 *
 * MEASURED ON THE SHIPPED BANK, 2026-12-03. 300 items, 297 single-select. 25
 * options carry one of the phrases below: 23 of them are distractors and 2 are
 * correct answers. So P(an option is wrong | it contains a hedge) = 0.92,
 * against 0.75 for a four-option item. A candidate who eliminated every hedging
 * option would be right 92% of the time without reading a stem.
 *
 * 22 items carry the exploitable pattern - at least one hedged distractor and
 * no hedge on the key. 17 of those are in `items/generated.ts` and 5 are
 * authored, which matters: the generated half is the half that has already been
 * through the option-length pass.
 *
 * HOW IT WAS FOUND. `planAuthoredOptionLengths --write` was run on 2026-12-03 to
 * fix eleven length-cue offenders and produced seven patches, every one of which
 * appended a hedge to a distractor. The patches were rejected and the items
 * fixed by hand instead. The generator had been about to trade a measured cue
 * for a worse one, and nothing would have objected: three of the seven carried
 * `triage=needs_human severity=low`, which does not block.
 *
 * WHY THIS IS NOT `SELF_DEFEATING`. That list in `certOptionLength` names text
 * that DISPARAGES an option - "even if", "needlessly", "pointlessly". A
 * concessive construction tells the reader the option is wrong. A hedge does
 * the opposite: it makes a wrong option sound considered. Both are tells, they
 * are not the same tell, and a phrase on one list has no business on the other.
 *
 * PURE. No model, no database. This module says whether and where; it never
 * rewrites anything.
 *
 * INTENDED SECOND CALLER, not wired yet. `planAuthoredOptionLengths` should
 * refuse its own output when `hedgePhrases` finds something in the text it just
 * wrote. That is the root-cause fix; the bank guard that uses this module is
 * only the ratchet behind it.
 */

/**
 * Vacuous hedging phrases.
 *
 * Every entry was observed in the shipped bank or in the seven rejected
 * patches - none is hypothetical. Word-boundary anchored, because "thereby"
 * must not be found inside a longer word and "aiming to" must not match
 * "claiming to".
 *
 * DELIBERATELY NARROW. A phrase earns a place here only when it adds no
 * testable claim. "Ensuring that" is here; "ensures the lock is released" is
 * not, because that names a mechanism and could be wrong. Widening this list
 * until it catches ordinary technical prose would make the guard fire on
 * correct answers and teach people to silence it.
 */
export const HEDGE_PHRASES: ReadonlyArray<RegExp> = [
  /\baiming to\b/i,
  /\bwhich aims to\b/i,
  /\bwith the goal of\b/i,
  /\bin order to improve\b/i,
  /\bto ensure consistency\b/i,
  /\bensuring that\b/i,
  /\bthereby\b/i,
  /\bdocumenting the sequence\b/i,
  /\badjusting parameters\b/i,
  /\badjusting weights\b/i,
  /\bfor optimization\b/i,
  /\bto influence outcomes\b/i,
  /\bimprove specificity\b/i,
  /\bimprove clarity\b/i,
  /\breduce total processing time\b/i,
];

/** Every hedge phrase present in `text`, as source strings. Empty when clean. */
export function hedgePhrases(text: string | null | undefined): string[] {
  const t = text ?? '';
  return HEDGE_PHRASES.filter((r) => r.test(t)).map((r) => r.source);
}

export interface HedgePlan {
  /** Option keys whose text carries at least one hedge. */
  hedgedKeys: string[];
  /** How many hedged options are the correct answer. 0 or 1 for single-select. */
  onCorrect: number;
  /** How many hedged options are distractors. */
  onDistractor: number;
  /**
   * True when a hedge sits on at least one distractor and on NO correct answer.
   * This, not the mere presence of a hedge, is the exploitable shape: it is what
   * lets "eliminate the hedging option" pay better than chance.
   */
  exploitable: boolean;
}

/**
 * Where the hedges in one item sit.
 *
 * Multi-select is returned empty rather than analysed. With two correct answers
 * "the hedging option" has no single thing to compare against, and guessing at
 * one would put noise into a measurement whose whole value is that it is exact.
 */
export function hedgePlan(
  item: Pick<RubricItem, 'question_key' | 'options' | 'correct_keys'>,
): HedgePlan {
  const none: HedgePlan = { hedgedKeys: [], onCorrect: 0, onDistractor: 0, exploitable: false };
  if (item.correct_keys.length !== 1) return none;

  const correct = item.correct_keys[0];
  const hedgedKeys: string[] = [];
  let onCorrect = 0;
  let onDistractor = 0;

  for (const option of item.options) {
    if (hedgePhrases(option.text).length === 0) continue;
    hedgedKeys.push(option.key);
    if (option.key === correct) onCorrect += 1;
    else onDistractor += 1;
  }

  return {
    hedgedKeys,
    onCorrect,
    onDistractor,
    exploitable: onDistractor > 0 && onCorrect === 0,
  };
}

export default hedgePlan;
