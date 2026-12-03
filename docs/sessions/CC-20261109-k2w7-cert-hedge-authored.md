# CC-20261109-k2w7 — the five authored hedge items, and the cue I traded for another

Date: 2026-12-03
Branch: `workstream/cert-hedge-authored`, off `origin/main` `b9d8830c4`
Follows: #4680 (the hedge guard), #4685 (open, unrelated)

## Result

The authored half of the hedge baseline is **zero**. Measured, controls behaving (a nonsense
phrase matches 0 options; `\bthe\b` matches 847, proving the scan reaches option text):

| | Before | After |
|---|---|---|
| Options carrying a hedge | 25 | **20** |
| on a distractor / on the key | 23 / 2 | **18** / 2 |
| Exploitable items | 22 | **17** |
| authored / generated | **5** / 17 | **0** / 17 |
| P(wrong \| hedge) | 0.9200 | 0.9000 |

The rate barely moves, which is the point the guard's own comment makes: the rate is a weak
ratchet. The real result is 22 exploitable items down to 17, and the authored half closed.

## I was wrong, and the sibling guard caught it

I recommended this work twice, in #4680's body and on RND-19, as cheap: the hedges are trailing
comma-prefixed clauses, so **"removing one needs no authoring, unlike the length-cue fixes."**

That was wrong. Deleting the five clauses worked exactly as described, and then `bankLengthCue`
failed with two assertions naming all five items. **The hedge clauses had been padding those
distractors.** Remove the padding and the correct answer becomes the longest option in every one of
the five, which is a different and equally reliable giveaway. The deletion traded one cue for
another.

So the real fix is what the length-cue fixes needed all along: delete the hedge AND lengthen the
distractor with substantive content. `lengthPlan` names the target and the character window, so
each rewrite was authored to spec rather than guessed:

| Item | Window | Result |
|---|---|---|
| `CCARF-B1` | 102-136 | 123 |
| `CCARF-D3-04` | 99-133 | 116 |
| `CCARF-D4-01` | 112-146 | 140 |
| `CCARF-D4-03` | 112-146 | 145 |
| `CCARF-D4-26` | 119-153 | 143 |

In all five the option needing lengthening was exactly the one I had de-hedged. That is the
evidence that the hedge was padding rather than content, and it is why the two cues cannot be
worked on independently.

**The lesson worth keeping:** a cue fix that only removes text will tend to create a length cue,
because the removed text was making the distractor long enough. The two guards have to be run
together, and from now on they are each other's regression check rather than two separate checks
that happen to live in the same folder.

## What the tests prove, and what they do not

Both guards verify the cues are gone and that no new cue appeared. **Neither can verify that a
rewritten distractor is still unambiguously wrong.** That is a pedagogical judgment, not a
measurable property, so the five additions are flagged in the PR as the part that needs a human
read. Each was written to amplify the option's existing wrongness rather than soften it:

| Item | Added | Why it stays wrong |
|---|---|---|
| `CCARF-B1` | `, and logs the acknowledgement` | still asks the party requesting the refund to enforce the cap on itself |
| `CCARF-D3-04` | `, which they then paste in` | makes "moves the paste rather than removing it" explicit |
| `CCARF-D4-01` | `, and merges both sets of extracted values` | still the wrong population; the failures returned a value |
| `CCARF-D4-03` | `, treating the rest as general inquiries` | still a sensitivity hack rather than a definition |
| `CCARF-D4-26` | `, leaving the vote nothing to decide` | doubles down on the determinism claim that is the error |

## Two corrections to earlier statements of mine

**Option letters.** The `item()` factory reorders options, so the letters in the source files are
not the letters a candidate is served. I had noted that four of the five hedges sat on option D;
that was source order and means nothing about the served form. It also matters practically: the
authoring target has to be matched by option TEXT, not by letter.

**A misread failure.** I briefly read the stale-baseline failure as seven entries. `+ 7` is jest's
line count for the diff block (`Array [`, five entries, `]`), not an element count. There were
exactly five, as expected.

## The ratchet fired for real, not under a planted mutation

`KNOWN_HEDGED` may only shrink: a fixed item makes its entry stale and the suite fails until the
entry is deleted. After the deletions it failed naming all five, which is the same mechanism that
drove the length-cue baseline from eleven to two in #4671. The entries are now gone, with a comment
recording what they were and why deletion was the whole fix, so the next reader does not
reconstruct it from a git log.

## Verification

- `bankHedgeCue` + `bankLengthCue`: 2 suites, 22 tests, passing. Run together deliberately.
- Backend `tsc --noEmit`: clean, read off the output artifact rather than the exit code.
- **No production certification write.** Source bank only: no database, no minted revisions, which
  is what Ali ruled out.

## Still open

The seventeen generated offenders, which need minted revisions and therefore a production write.
And the root cause: `planAuthoredOptionLengths` should call `hedgePlan` and refuse its own output,
so a generator cannot emit a hedged distractor at all. This PR removes the authored instances; it
does not prevent new hand-written ones beyond the ratchet catching them.
