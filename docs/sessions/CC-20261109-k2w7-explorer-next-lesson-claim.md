# CC-20261109-k2w7 — Explorer drafts: the "next lesson" claim nothing can resolve

**Date:** 2026-12-06
**Branch:** `workstream/explorer-next-lesson-claim`
**Basecamp:** https://app.basecamp.com/3945211/buckets/7463955/todos/10579309046

---

## What happened

Ali pulled a message out of the Maya approval queue. Subject: *"Your next lesson is MCP
server."* Body: *"The next lesson to tackle is about building an MCP server."* Neither is
true. Nothing in the system resolves a curriculum position for any learner —
`ExplorerFactSet.progress` is empty by construction, because no such field exists on the
profile.

The guard written for exactly this sentence shipped two days earlier, on 2026-12-04.

## The part worth remembering

**The guard was deployed, running, and correct.** `7257e20e5` is an ancestor of the deployed
image `58a93797`. It ran on every draft: 1,046 since it shipped, `fact_set_present: true` on
100%, 0 false, 0 absent. It fires: 74 drafts refused for a progress claim, 209 rejected
overall. Queried the probe directly and the exact subject **is** caught.

A module being correct is not evidence that the claim cannot reach a person. Three things sat
between the guard and the queue.

## Defect 1 — the subject verdict was computed and thrown away

`renderDecisionDraft` called `deps.validateSubject`, used the **rewritten subject** it
returned, and never read its `issues`. `subjectChecked` appeared at exactly two lines in the
file: the one that created it and the one that took `.subject` off it.

Measured in production on 2026-12-06:

| | |
|---|---|
| Drafts since the guard shipped | 1,009 |
| Carrying a second-person subject | 115 |
| Rejected drafts in that window | 209 |
| **Rejected on their subject** | **0** |

Every refusal came from the body. `messageValidatorService`'s own header says a screen
covering the body alone "is not a screen, it is somewhere for the claim to move" — true of
the validator, false of its caller. **A comment is not authority; check what the caller does
with the verdict.**

Why no test caught it: the existing render harness never sets `deps.validateSubject` at all,
so every test in that suite exercised the `{ subject, issues: [] }` fallback. A stub that
returns no issues cannot tell you whether issues are honoured.

## Defect 2 — the pattern was anchored on the second person

The generator dropped the pronoun. Probe, with controls in both directions:

| text | before | after |
|---|---|---|
| "The next lesson to tackle is about building an MCP server." | PASSED | refused |
| "Your next step is to build an MCP server." | refused | refused |
| "The program covers building an MCP server." *(must pass)* | PASSED | PASSED |
| "In the next lesson **of the program**, builders wire up an MCP server." *(must pass)* | PASSED | PASSED |

29 of the 1,009 drafts use the third-person form against 15 still using the second. The
paraphrase had become the more common one, which is what a pattern anchored on a pronoun will
always produce.

**What decides it is the word after the noun**, deliberately. The program-scoped form was
already an allowed case with a test behind it and stays one. A blanket ban on "the next
lesson" would have turned this into the topic ban the guard has refused to be since it
shipped — and would have refused honest copy.

## Defect 3 — the seeded prompt instructed the model to fabricate

Step 0 of Explorer Learning Momentum said: *"Name the next lesson supplied in the context and
say in one sentence why it follows from where they are."* **Nothing supplies one.** Its seeded
subject was the literal `'Your next lesson'`, which is also `renderDecisionDraft`'s
last-resort fallback when the model returns no subject — so the fallback was itself a claim
the guard refuses on sight, and any draft falling back to it could only be rejected.

Those 74 refusals were the gate working. The prompt was the defect. A guard cannot fix a
prompt that demands an unresolvable fact; it can only refuse everything the prompt produces.

The prompt lives in `follow_up_sequences.steps`, which `seedExplorerGrowthCampaigns` rewrites
on **every server boot**. So this ships with the normal deploy and needs no manual production
write.

## Also fixed

A fact set with no `progress` list threw `Cannot read properties of undefined (reading 'some')`
rather than failing closed. Several callers build the set by hand, including a harness in this
repo that predates the field. Widening the pattern made that path far more likely to be taken,
and the throw would have surfaced inside a caller whose catch reads it as a generation failure.
It now reads as "resolved nothing" — the only safe default, since the other one would make an
incomplete fact set the most permissive object in the system.

## Changes

| File | What |
|---|---|
| `services/explorerGrowth/drafts/renderDecisionDraft.ts` | Subject issues flow into the gate, through the same brain allow-filter the body path uses; set `valid`; recorded as `subject_issues` |
| `services/explorerGrowth/explorerFactGuard.ts` | Third-person patterns; `isGrounded`/`scan` tolerate a missing list |
| `seeds/explorerGrowth/explorerSequenceDefinitions.ts` | Momentum step: new subject, prompt that forbids the position claim |
| `seeds/explorerGrowth/explorerCampaignDefinitions.ts` | Description corrected (the **key** is unchanged — it is the lookup live rows carry) |
| `drafts/__tests__/renderDecisionDraftSubjectVerdict.test.ts` | NEW — 10 tests |
| `__tests__/explorerFactGuard.test.ts` | +7 cases, controls both directions |
| `seeds/.../explorerSequenceDefinitions.test.ts` | +5, scanning every seeded subject and prompt |

## Verification

- **22 new tests.** The render tests wire the **real** subject and body validators, not stubs,
  because the stub is what hid the defect.
- **141 suites pass, 0 fail** across the explorer, seed, validator and maya areas (2,718 tests).
- `tsc --noEmit`: exit 0, empty output. **An empty tsc output has read as a false pass in this
  repo before**, so a deliberate type error was planted in `explorerFactGuard.ts` to prove the
  compiler reads it: `explorerFactGuard.ts(207,7): error TS2322`, exit 2. Then restored.

### Mutation testing

Every mutation breaks one thing this change claims to do. A survivor means the test covering
it does not.

| Mutation | Result |
|---|---|
| M1 — subject issues recorded but not fed into `valid` (the plausible half-fix) | **CAUGHT**, 2 failed |
| M2 — the third-person pattern removed | **CAUGHT**, 3 failed |
| M3 — the seeded subject reverted to `'Your next lesson'` | **CAUGHT**, 1 failed |
| M4 — a missing `progress` list grounds everything (the permissive default) | **CAUGHT**, 1 failed |
| M5 — control: deliberate type error, to prove `tsc` reads the file | **CAUGHT**, exit 2, named the file and line |

M1 is the one worth noting: recording the issues on the row while still returning `valid: true`
would look exactly like a fix in a diff and would ship the same message. Two tests fail on it.

**A note on the harness itself.** The first mutation run crashed on a `cp1252` decode error,
left M1's mutation applied, and the background-task wrapper still reported **exit code 0**.
Checking the tree rather than the status caught it. A wrapper's exit code is not the command's
— that is the second time in two days.

## Expected effect on the queue

**Fewer drafts, not more.** Subject refusals start counting, and the prompt stops producing
the claim in the first place. A drop in queued drafts after this deploy is the gate working.

## Still open

- `renderBrainPickBlock`'s `their_progress` block still says "and the one next step", which
  leans the generator toward a position claim. The guard allows the CTA form
  ("your next step is waiting on your Today page") and refuses the curriculum-naming form, so
  this is a prompt-quality item rather than a leak. Not touched here: scope lock.
- No curriculum position is resolvable for any learner. When one becomes resolvable, the
  resolver fills `progress`, these sentences become sayable **when true**, and the momentum
  step can ask for one again. Nothing in this change blocks that.
