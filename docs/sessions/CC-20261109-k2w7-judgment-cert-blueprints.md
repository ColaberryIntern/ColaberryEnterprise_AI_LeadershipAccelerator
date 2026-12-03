# CC-20261109-k2w7 — "judgement" in the certification item banks

Date: 2026-12-03
Follows: `CC-20261109-k2w7-judgment-spelling.md` (PR #4664, merged `5a90eac1b`)

## What changed

**18 occurrences of `judgement` to `judgment` across 9 files** in
`backend/src/data/certBlueprints/`. Eighteen, not the seventeen reported earlier: one line
(`items/d2ToolsAndMcp.ts:178`) carries the word twice.

| File | Kind |
|---|---|
| `items/d3ClaudeCode.ts` | **answer option text** (option D of CCARF-D3-22) |
| `items/d4PromptEngineering.ts` | **answer option text** (option C of CCARF-D4-03) |
| `ccarFoundationsItems.ts` | 1 comment + 3 learner-facing (rationale, 2 distractor rationales) |
| `items/d1Architecture.ts` | 1 comment + 3 learner-facing |
| `items/d2ToolsAndMcp.ts` | 1 rationale, 2 occurrences on one line |
| `items/d5ContextAndReliability.ts` | 1 distractor rationale |
| `ccarRubric.ts` | rubric `why` string |
| `typeCertificationMap.ts` | comment |
| `__tests__/bankShape.test.ts` | comment |

**A correction to what was reported on PR #4664.** That PR's description said
`ccarFoundationsItems.ts:128` ships `'A judgement call between defensible positions.'` as an
answer *option*. It is a **distractor rationale** — the text shown to explain why option B is
wrong. Still learner-facing, so the work is unchanged, but the earlier claim was imprecise.
The only true answer-option hits are the two named at the top of the table.

## The risk that was flagged, and why it dissolved

PR #4664 deliberately left this alone, on the grounds that changing certification item text a
learner may already have answered has a wide blast radius. That was the right thing to raise
and the wrong thing to assume. Measured, read-only, against production:

- **Answer keys are letters, not text.** `item(...)` takes `correct` as `['A']`, so option
  text is not load-bearing for scoring.
- `CertQuestionRevision` is **append-only by design**: its own header says an edit creates a
  new revision rather than rewriting one, "so an attempt answered last month" still points at
  what it was answered against.
- **22 revisions in production contain `judgement`, and every one has
  `exposure_count = 0` and `correct_count = 0`.** 13 approved, 7 draft, 2 retired. **No
  learner has ever been served any of them.** There is no answered text to invalidate.

So the change is low risk. The check was still worth running: the conclusion was measured,
not assumed, and the measurement is what made it safe to proceed rather than the argument.

## Verification, and what it does NOT prove

- `jest certBlueprints certPrep`: **26 suites, 458 tests, all pass.**
- `tsc --noEmit`: exit 0.
- Grep: 18 occurrences before, **0 after**; `judgment` present in all 9 files.

**The 458 passing tests give almost no signal about the text itself, and a planted control
proved it.** A correct answer in `d3ClaudeCode.ts` was deliberately padded to be far longer
than its distractors — exactly the length-cue defect the `ccarFoundationsItems.ts` header
describes as the worst offender this bank ever had — and **every relevant suite still passed**:
`certOptionLength`, `bankRubricFloor`, `bankShape`, `ccarFoundations`, `certBankRubric` and
`certLengthPass`, 57 tests across the real-bank four.

The first control run was aimed at the wrong suite. `certOptionLength.test.ts` tests the pure
`lengthPlan` helper against hand-built fixtures and never reads the shipped bank, so its pass
was correct behavior. Re-aiming at the suites that *do* load the real bank gave the same
result.

**The gap:** `assignAnswerPosition` in `items/itemFactory.ts` guarantees answer **position**
(FNV-1a of the question key, modulo the option count), not **length**. Length is handled by
`certDistractorLengthener` / `certLengthPass` as a *pass* that is run, not a *guard* that
holds. Nothing fails if the length cue comes back in the shipped bank. Given the file header
records that 19 of 20 items once had the correct answer as the longest option — a candidate
reading nothing but lengths would have scored 95% — that is worth a guard of its own.

Not fixed here, because a length guard over the real bank is a separate change with its own
test design, and bundling it into a spelling fix would hide it.

## What this does NOT fix

**Production still carries `judgement` in those 22 revision rows.** This change edits source
data files; the rows were seeded from them and are not rewritten by a merge. Correcting the
live rows means a re-seed, which by design mints revision N+1 rather than editing in place,
and that is a production content write — not done, and not to be done without an explicit
decision.

Given `exposure_count = 0` across all 22, nobody is currently reading the old text, so there
is no urgency. The seed path is `src/scripts/seedCertPrepContent.ts`, and
`seedCertPrepContent.sameContent.test.ts` shows it compares content, so a re-seed after this
merge would detect the change rather than no-op.
