# CC-20261109-k2w7 — fixing nine of the eleven length-cue offenders

Date: 2026-12-03
Follows: `CC-20261109-k2w7-bank-length-cue-guard.md` (PR #4667, merged `62360174c`)

## The headline

Nine of the eleven pinned offenders are fixed, the ratchet is down from eleven to **two**,
and **the model's own patches were rejected** because they would have traded a length cue
for a style cue that is already measurably worse.

## Eleven splits nine / two, and the two cannot be fixed here

`planAuthoredOptionLengths` plans over `HAND_AUTHORED_ITEMS` — 150 of the 300.

- **Nine are authored** and fixed in this change.
- **Two are generated**: `CCARF-D4-54`, `CCARF-D5-36` live in `items/generated.ts`, which is
  written out AS STORED to mirror the database. That file's header is explicit that option
  order is "the order a student was approved to be served" and that re-deriving it "would
  register as drift against the database it came from." They cannot be fixed in the repo
  alone; the sanctioned path is `balanceCertOptionLengths` minting new revisions, which is a
  **production write on certification content** and awaits a decision.

## The model's patches were rejected, and the number is why

`--write` ran in the backend container: **7 patched, 2 refused** (`out_of_bounds` — the model
overshot the character window, so the gate rejected it, which is the gate working).

Every one of the seven appended a vacuous hedging clause:

> "documenting the sequence of events" · "adjusting parameters for optimization" · "aiming to
> improve specificity and accuracy" · "which aims to improve clarity for the agent" · "applied
> to each module to ensure consistency" · "aiming to reduce total processing time" · "adjusting
> weights to influence outcomes"

Three carried `triage=needs_human severity=low`, so the automated gate did not block them.
Measured across the bank:

| Half | P(option is WRONG \| it contains a hedge) | Hedging distractors |
|---|---|---|
| Authored (barely passed yet) | 1.00 (5 of 5) | 5 |
| **Generated (already length-passed)** | **0.90 (18 of 20)** | **18** |
| Whole bank | **0.92** | 23 |

Chance is 0.75. **A hedge is already a reliable tell that an option is wrong, and the
generated half — the half that has been through this pass — carries most of it.** Shipping
seven more distractor-only hedges would have worsened a measured cue in order to fix a
different one.

`SELF_DEFEATING` in `certOptionLength.ts` does not catch this. It lists text that
*disparages* an option ("even if", "needlessly", "pointlessly"). Vacuous hedging is a
different failure mode and passes every existing check legitimately.

## What was shipped instead

Nine hand-authored extensions, each adding a **concrete detail that commits the distractor
further to the error its own rationale names**, so the item cannot become arguable:

| Item | Extension | Why it stays wrong |
|---|---|---|
| `CCARF-A5` | ", with the subagent id recorded" | Still after-the-fact: "aids the investigation after a reader has already been misled." |
| `CCARF-D1-19` | ", using the transcript that preceded it" | Doubles down on reasoning: "the hook sees a call, not reasoning." |
| `CCARF-D2-03` | ", restating the phrasing rules each turn" | Still prompt-side: "a probabilistic fix for an interface problem." |
| `CCARF-D2-07` | ", written in full sentences for the agent to read" | More prose: "better prose the model still has to interpret." |
| `CCARF-D2-13` | ", counted across a sample of recent runs" | Still selection accuracy, "a description problem first." |
| `CCARF-D3-20` | ", the same number for every module" | Sharpens the arbitrariness: "too many for some, too few for others." |
| `CCARF-D4-21` | ", with no cap on simultaneous requests" | Names the failure: "trips the rate limit and still restarts from nothing." |
| `CCARF-D4-24` | ", as must every other consumer" | States the defect: "pushes the guarantee onto each consumer." |
| `CCARF-D5-07` | ", raising the temperature each attempt" | Commits further: "manufactures confidence rather than resolving ambiguity." |

Each edit was applied through a script that **refused** any edit failing: exactly-one textual
match in its file, landing inside `lengthPlan`'s character window, unchanged first word,
unchanged trailing punctuation, pure extension (not a rewrite), no `SELF_DEFEATING` phrase,
and **no hedging phrase**. It caught two of my own first attempts — `CCARF-A5` overshot by 4
characters, and `CCARF-D1-19` failed to match because the source escapes the apostrophe as
`model\'s`, so the file bytes differ from the logical text. Both corrected before anything
was committed.

Two further refinements were made on a second read, for prose rather than for the checks:
`D4-24` originally dropped a verb, and `D1-19` repeated "before the call".

## Verification

- `jest certBlueprints certPrep`: **27 suites, 468 tests, all pass.**
- `tsc --noEmit`: exit 0.
- `git diff` of added lines contains **0** hedging phrases, checked independently of the
  apply script's own gate.

**The ratchet proved the fix rather than merely permitting it.** With the nine fixed and the
baseline untouched, the guard FAILED on exactly one assertion — "the baseline only shrinks" —
naming all nine as stale entries. That is the shrink-only rule doing the job it was written
for a few hours earlier: it forced the list down rather than letting nine fixed items sit as
a standing exemption. After pruning to the two generated keys, all 10 pass.

The two-sided rate band still passes, so fixing nine did not push the bank below the floor
where "eliminate the longest" starts to pay.

## Not done

- **The two generated items.** Needs a production content write. Ali's call.
- **A hedge guard.** The measurement above (P(wrong | hedge) = 0.92 against a chance 0.75)
  says this is a real cue, and 23 options already carry it. It deserves the same treatment
  the length cue just got: a per-item check plus a shrink-only baseline. Not bundled here,
  because a guard over a cue is a different change from fixing nine items, and bundling it
  would hide both.
