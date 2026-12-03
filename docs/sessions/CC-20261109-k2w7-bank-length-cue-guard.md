# CC-20261109-k2w7 — guarding the length cue per item, not just per bank

Date: 2026-12-03
Follows: `CC-20261109-k2w7-judgment-cert-blueprints.md` (PR #4665, merged `184f6caf9`)

## A correction to what the last session note said

That note, and PR #4665's description, said **no test guards the shipped bank's option
lengths**. That is wrong, and the correction matters because it changes what the real
problem is.

`certBankRubric` carries `LENGTH_CUE_MAX = 0.6`, and `certBankRubric.test.ts` genuinely
runs `auditBank` over `CCAR_F_ALL_ITEMS`. **A bank-level guard exists and does cover the
shipped bank.**

The gap is **calibration, not absence**. Measured on 2026-12-03:

| Measure | Value |
|---|---|
| Items | 300 (297 single-select, 3 deliberately multi-select) |
| Items with a unique longest option | 281 |
| Key is that longest option | 74 |
| **Exploitable rate** | **0.263** |
| `certBankRubric` cap | 0.60 |

The bank sits at 26%, essentially chance for a four-option item, against a cap of 60%.
That is about 34 points of headroom: **roughly a hundred items could acquire the cue
before anything failed.** So the control that padded one item and saw every suite pass was
behaving correctly. The conclusion drawn from it was not.

## What this adds

`backend/src/data/certBlueprints/__tests__/bankLengthCue.test.ts`, 10 tests. Two things the
0.6 cap cannot express:

1. **A per-item invariant.** `lengthPlan` already decides, for one item, whether the key is
   the longest option and whether the key-salted hash blesses it; a non-null `target` means
   "still has an unfixed cue". Nothing asserted that across the bank, so one regression was
   invisible. Now it fails.

2. **A two-sided rate band**, floor 0.15 and ceiling 0.40. The 0.6 cap is one-sided, and a
   bank where the key is *never* longest is also exploitable — the longest option becomes a
   reliable thing to eliminate. `KEEP_EVERY = 3` exists precisely so the bank lands at
   chance rather than at zero, and nothing asserted the lower end.

## Eleven known offenders, as a ratchet rather than an exemption

Eleven authored items carry an unfixed cue today: `CCARF-A5`, `CCARF-D1-19`, `CCARF-D2-03`,
`CCARF-D2-07`, `CCARF-D2-13`, `CCARF-D3-20`, `CCARF-D4-21`, `CCARF-D4-24`, `CCARF-D4-54`,
`CCARF-D5-07`, `CCARF-D5-36`.

They are named in the test and **the list may only shrink**. Two assertions enforce that: a
new offender outside the list fails, and **an entry that has since been fixed also fails**,
so the baseline cannot rot into a permanent allowance as people fix things.

They are not fixed here. Fixing one means rewriting a distractor so it overtakes the key
without becoming arguable, which is authoring — `planAuthoredOptionLengths` does it through
a model in the backend container and emits repo patches for review. Eleven silent content
edits do not belong in a test-only change.

## Verification

- `jest bankLengthCue`: **10 passed.**
- `jest certBlueprints certPrep`: **27 suites, 468 tests, all pass** (was 26/458 before this
  file).
- `tsc --noEmit`: exit 0.

### Three controls, because a data-property guard is exactly the kind that stops looking

| Control | Expected | Result |
|---|---|---|
| Pad a real authored item's correct answer past every distractor | per-item assertions fail | **2 failed** |
| Delete a key from the baseline, simulating a new offender | regression assertions fail | **2 failed** |
| Add a clean key to the baseline, simulating a stale exemption | the shrink assertion fails | **1 failed** |

Control A is the one that matters: it is the same padding that passed every suite before
this file existed.

The guard also carries its **own control inside the test file**, run on every CI pass: it
finds an unblessed item, pads it synthetically, asserts the cue is flagged, then asserts the
same item unpadded is clean — so the flag is attributable to the padding and the guard cannot
quietly become vacuous.

## What this does not do

- It does not fix the eleven. That is content work, and it is the obvious next piece.
- It does not tighten `certBankRubric`'s 0.6 cap. The per-item check makes the cap close to
  redundant for authored items, but the cap also covers generated items whose text lives in
  the database and never passes through this file. Changing a shared threshold is a wider
  decision than adding a test.
