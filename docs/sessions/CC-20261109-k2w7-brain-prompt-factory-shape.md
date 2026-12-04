# CC-20261109-k2w7: why the build-prompt shelf was empty, and the four authored facts

Date: 2026-12-03
Branch: `workstream/brain-prompt-factory-shape`, off `origin/main` `0663b222d`
Ticket: RND-12, "Maya brain: author ai_fact and build_prompt items so all five shelves rotate"

## What I set out to do, and what I found instead

RND-12 reads as an authoring task: write some facts, write some build prompts, fill the shelves.
I had six items hand-written and two of them test-built before I looked for the mechanism that
already owns this, which is the wrong order and is the second time this session that order has
cost me work.

There is a factory. `runBuildPromptFactory` reads the week's most viral "someone built X"
signals, has the model write a full brief, puts it through `structuralCheck`, and stores a
DRAFT. **So a build prompt is not a one-line tip, which is what I had written.** The governed
shape is a complete brief: a role, four numbered sections in order, a plan that waits for
approval, a named concrete stack, and a runnable acceptance test. My two hand-written prompts
would have been rejected by the repo's own gate, correctly.

Facts are the opposite, and deliberately so: `POST /api/admin/maya-brain/items` takes
`kind: z.literal('ai_fact')` and nothing else. There is no fact generator, because a fact Maya
tells a learner has to be read off a primary source by a person. So the split is: **prompts are
generated and checked, facts are authored and reviewed.**

## The actual defect: the factory has never produced anything

Run against production, read-only:

```
rejected  0.825  Automated Marketing Workflow Builder
          problems: missing section "Plan first"; missing section "Build"; ... ; acceptance test is not runnable
rejected  0.779  Build Your Own AI Trust Layer
rejected  0.760  Unified Support Inbox for Teams
```

Zero of four. That is why the `build_prompt` shelf is empty, and no amount of authoring by me
would have fixed it.

Dumping the raw model output showed the gate is right and the instruction is wrong. One draft
produced all four sections correctly and still failed on this acceptance test:

> Run the command `python main.py` and check that the application starts without errors.

`EXPECT_RE` wants `expect|expected|should|must|passes|returns|shows|prints`. "Check that it
works" names a command but no expected result, so the gate drops it, which is the behavior I
want, since an acceptance test with no expected result cannot be failed. The instruction simply
never said so. It described the shape in prose (`- "1. Plan first:" list the files...`) and asked
for `"<the command to run and the result it should show>"`, and the model satisfied that
semantically without satisfying it lexically.

**I changed the writer, not the checker.** Loosening a gate to admit what the model happens to
produce would have been the easy fix and the wrong one.

Three changes to `factorySystemPrompt`:

1. The four headings are now shown as a literal skeleton, each at the start of its own line, as
   plain text. `structuralCheck` anchors on `\n<digit>. <Label>:`, so a heading the model
   decorates with bold or a hash reads as a missing section.
2. Both "4. Prove it:" and `acceptance_test` must carry a backticked command, and the acceptance
   test must say what it should show, in the word "should".
3. Section 1 must contain the words "Wait for my OK".

## Proven against the live model before merge, not after

The fix is in a prompt, so a unit test cannot tell me whether it works. I transpiled the branch's
source, loaded it in the production container against the container's own modules, and judged
each draft with the **deployed** `structuralCheck` rather than the branch's copy of it. Nothing
was stored; the trial never touches `createDraft`.

| Instruction | Signals | Passed |
|---|---|---|
| deployed | 4 | **0** |
| new, after change 1 and 2 | 4 | 3 (the miss: no wait-for-approval) |
| new, after change 3 | 6 | **6** |

The one rejection in the middle run is what produced change 3.

## The four facts

Shipped as code in `seedMayaBrainFacts.ts` so the copy and the sources are reviewable in the
diff rather than appearing as rows somebody inserted. Dry run by default; `--apply` stores
drafts and nothing else.

| Fact | Source |
|---|---|
| 35 percent growth, 2025-2035, ~24,800 openings a year | BLS Occupational Outlook Handbook |
| $120,230 median, May 2025, against $50,980 all occupations | BLS, same page |
| SWE-bench Verified 60 percent to near 100 percent in a year | Stanford HAI AI Index 2026 |
| Organizational AI adoption 88 percent | Stanford HAI AI Index 2026 |

**Four of these numbers were wrong when I first wrote them**, taken from a search-engine summary:
34 percent, 2024-34, $112,590, 23,400. Every one changed after opening the primary page. Each
fact now records the sentence that carries its number, and a test asserts that sentence exists
and is dated.

The load-bearing test is that all four clear the real `approvalProblems` gate, so none of them
is a draft that can never be approved.

## Idempotency

The factory is protected by the unique index on `(kind, signal_id)`. The admin fact-create path
carries no `signal_id`, so facts are not, and a second run would duplicate them. The seeder
therefore matches on title, case-insensitively, in any status, and skips. A test runs the whole
set twice and asserts zero inserts on the second pass.

## Verification

- `buildPromptFactory` 16 tests, `seedMayaBrainFacts` 6 tests, 2 suites, passing. Read off the
  `Test Suites:` line, not just `Tests:`.
- Backend `tsc --noEmit` clean, with a planted control error (`zz_tsc_control.ts`) in the same
  run: tsc reported exactly that error and nothing else, then the control was removed. A clean
  tsc on this repo is not trustworthy without one.
- The new assertion about heading placement was checked against `origin/main`: 0 of 4 headings
  start a line there, 4 of 4 here, so the test discriminates rather than passing vacuously.
- One test failed honestly along the way: my stub row helper never spread its override, so every
  fake row carried the same title and the idempotency test could not pass. Fixed in the helper.

## Nothing stored, nothing approved, nothing sent

This PR changes an instruction and adds a script. It stores nothing by itself. After deploy the
sequence is: re-run `--draft` with no `--apply` to confirm the deployed code passes (the trial
above used transpiled source, which is evidence but not the deployed artifact), then `--apply`
for facts and prompts, then test-build each prompt and record passed or failed honestly.

**Approval stays Ali's click.** Every write route is `requireFullAdmin`, and a draft reaches no
learner until a person approves it.

## One thing for Ali

These four facts clear the gate on a public primary source URL rather than a `CLM-nnn` Claim
Registry id; the gate accepts either. They are external claims Maya would state to learners, so
if the registry should carry a row for each first, the approve step takes a `source_label`, and
registry ids can go on at that point without re-authoring anything.

## Still open

`emitAiEvent` fails on every factory run: `ConnectionManager.getConnection was called after the
connection manager was closed`. The CLI closes sequelize before the instrumented model client
finishes persisting its cost event, so AI spend for factory runs is not being recorded. Not
fixed here; it is a separate defect in the script's shutdown order.
