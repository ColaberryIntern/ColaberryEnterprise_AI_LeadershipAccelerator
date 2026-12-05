# CC-20261109-k2w7 — Explorer drafts: the progress-claim guard

**Date:** 2026-12-04
**Session:** CC-20261109-k2w7
**Branch:** `workstream/explorer-progress-guard`
**Commits:** `7257e20e5`, `a3ff6f7c7`

---

## What triggered it

Ali read a draft sitting in the outbound approval queue. It told a real prospect she had
"completed 2 lessons" and that "your next lesson is building an MCP server."

Her own dashboard shows **0 of 77** graded cards, and nothing in the system knows what her
next lesson is. Both claims were false, and both were stated to her as fact.

## Why a prompt line would not have fixed it

The model invented neither claim, which is the part that matters.

- The **lesson count** came from the profile handed to the generator, which counts a
  different unit than the one the learner sees on her own screen.
- The **MCP sentence** came from a sales knowledge-base entry titled *"What is an MCP server
  and why am I building one?"* — a true statement about the **program** that the generator
  rewrote into a statement about **this person**.

So the generator was repeating its inputs faithfully. Telling it "don't claim progress"
would have been one more instruction competing with a profile field that says otherwise.

## Where the fix went

`backend/src/services/explorerGrowth/explorerFactGuard.ts` already enforces the April-14
rule at send time for three fact categories: dates, prices and seat counts. It reads the
**generated** text and refuses anything the resolved context does not support. It was
already wired into the draft refusal path through `renderDecisionDraft.ts`
(`deps.validate(generated.body, context, 'email')`).

It simply had no curriculum category. This adds a fourth kind, `progress claim`.

### The line is drawn at the person, not the topic

Mentioning the topic is fine — the program really does cover building an MCP server.
What the patterns catch is the conversion of that into a second-person claim about this
learner's position, because that is the part nothing resolves.

| Copy | Verdict |
|---|---|
| "The program covers building an MCP server" | passes |
| "Your next lesson is building an MCP server" | refused |
| "You've completed two lessons" | refused |
| "Your next step is waiting for you on your Today page" | passes |

A topic ban would refuse true copy and would be argued away the first time it blocked
something harmless.

### Two design decisions that are load-bearing

**The patterns run to the end of the sentence (`[^.!?]*`).** The matched text is what gets
compared against the resolved set, so a pattern stopping at "Your next lesson" would let
the resolver ground that *phrase* and thereby wave through whatever followed it. A test
asserting that a resolved position becomes sayable is what exposed this.

**`progress` is required on `ExplorerFactSet`, not optional.** Optional would let a future
resolver omit it silently and inherit the fail-closed default — safe, but silent. Required
makes the compiler stop anyone who adds a construction site without deciding what this
learner's curriculum position is, and that decision is the whole point of the field.

### It fails closed, and today that refuses all of them

`buildExplorerFactSet` resolves no curriculum position, because no such field exists in the
profile. `progress` is therefore empty for every learner and every progress claim is
refused. That is the correct reading of "we resolved nothing," and it matches the posture
of the rest of the module. When a real position becomes resolvable, the resolver fills
`progress` and these sentences become sayable **when true**, with no change to the guard.

## Verification

Measured, not assumed:

| Check | Result |
|---|---|
| Guard unit tests | **43 passed** (`explorerFactGuard.test.ts`) |
| The four affected suites together | **4 suites, 96 tests, all pass** |
| Real production draft bodies run through the real guard | **10 of 92 refused**, every one genuine, including both claims Ali reported |
| Control: bodies mentioning MCP at all | **29 of 92**, and they are *not* refused for it — the person/topic line holds |
| Control: a true program sentence | **0 refusals** |
| Control: the four real Today-page CTAs | **0 refusals** |
| Backend `tsc --noEmit` | **0 errors**, with the guard file confirmed present in the program via `--listFiles` |
| Test-file typecheck gate | **passes**; 408 errors/143 files → 399/140, baseline matched in both directions |
| Full backend unit suite (`jest.ci.config.ts --ci`) | 3,719 suites pass, 60,479 tests pass; **5 suites fail** |

### About those 5 failing suites

`mountLearnerPortalRoutes`, `generateReeseBehaviourInventory`, `generateReeseToolInventory`,
`morningFiveScheduleDoc`, `releaseDocumentCurrency`.

They are **pre-existing on main, not from this change.** Proven rather than assumed: the
same five suites were re-run at the base commit `1794f9236` and failed identically, 5 failed
suites / 5 failed tests. None of them touch `explorerGrowth` or `messageValidator`.

### A false green worth recording

The background runner reported "exit code 0" for the full suite while jest had actually
exited **1**. The wrapper command ended in a `tail`, so the reported status was the pipe's,
not jest's. The explicit `echo "EXIT=$?"` written into the output file is what caught it.
This is the same shape as every other false pass in this workstream.

## Over-reach found by real data, and corrected

The first run of the finished guard over 92 real bodies refused **18**. Four of those were
"your next step is waiting for you on your Today page" and similar — a call to action
pointing at a page, not a claim about curriculum position. Refusing it would have been the
guard overreaching into ordinary copy.

Meanwhile "your next step is to finish the Deep Dive lesson" is the same defect wearing a
different noun, so "step" could not simply be dropped. The line became *whether the sentence
goes on to name a curriculum item*. That took the count from 18 to **10, all ten genuine**,
and the four CTAs are now permanent allow-cases in the test suite.

## Files

| File | Change |
|---|---|
| `backend/src/services/explorerGrowth/explorerFactGuard.ts` | fourth fact kind, the `PROGRESS` pattern set, its own issue wording |
| `backend/src/services/explorerGrowth/explorerFactResolver.ts` | returns `progress`, empty, with the reason it is empty |
| `backend/src/services/explorerGrowth/__tests__/explorerFactGuard.test.ts` | 43 tests: 9 refuse-cases, 9 allow-cases, resolved-position, fail-closed, issue wording |
| `backend/src/services/__tests__/messageValidatorExplorerFacts.test.ts` | 5 fact-set literals name `progress` |
| `backend/src/services/explorerGrowth/__tests__/explorerKnowledgeGrounding.test.ts` | 2 literals |
| `backend/src/services/explorerGrowth/__tests__/explorerKnowledgeQuote.test.ts` | 2 literals |

## What this does not do

- It does not fix the **profile field** that supplied the wrong lesson count. The guard stops
  the claim reaching a person; the upstream count is still wrong and still wrong for anything
  else that reads it.
- It does not resolve a real curriculum position for anyone. Until something does, the honest
  behavior is to say nothing about where a learner stands.
- It does not change the approval gate. Every message still waits for a human click.
