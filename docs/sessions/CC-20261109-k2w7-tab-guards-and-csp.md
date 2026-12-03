# CC-20261109-k2w7 — four guards, and the two things discovery found already built

Date: 2026-12-03
Run: `loop-architect` `20261203-tab-guards`
Branch: `workstream/tab-guards-and-csp`, off `origin/main` `d3da06d43`
Follows: `CC-20261109-k2w7-fix-nine-length-cues.md` (PR #4671, merged `c8baf6aef`)

## The headline

Four guards over things that were true and unasserted. **The PR changes one line of runtime
behaviour** — the wording of a `console.warn` — and that is the honest description of it. Its value
is that four real properties can no longer regress silently.

Every control was mutation-tested. Four of the four guards were proven by breaking the thing they
guard and watching the named assertion fail, not by reading a green suite.

## Ali's four answers, which set the scope

| Question | Answer |
|---|---|
| What goes in the one PR | All four: validator log clarity, hedge-cue guard, send-window guard, CSP fix |
| Which policy a public demo is served under | Route's strict nonce policy wins |
| RND-2, `aiOpsScheduler.ts` at 873 lines | Its own PR, after this one |
| Production certification writes | Neither — leave both alone |

## Two scope corrections, because discovery found the work already done

This is the part worth remembering. Two of the four tasks were planned against a belief about the
codebase that turned out to be false, and in both cases the thing was already built.

**T2 was half-built.** `renderDecisionDraft.ts:614-620` already logs which validator issues the
shelf allowed, written 2026-12-02. What was missing was not the log but a **test** for it — delete
the block and every suite passed. So T2 became: the validator's own warn line, plus the test the
existing code never had.

**T4 was almost entirely built.** `mayaEmailService.test.ts:452-520` already asserts the `live`
refusal calling neither `claim` nor the transport with no ledger row consumed, the in-window replay
that then sends, `review` and `shadow` ignoring the window, and the active-days rule — with its own
real-clock control. Three of T4's five planned cases were duplicate coverage. T4 narrowed to the
one genuinely uncovered thing: nothing stops the windowed send being wired onto a cron that fires
outside the window.

Both were caught before writing the duplicate code. The plan audit independently found the T4
overlap, which is the second time this session an independent grader caught something a confident
plan asserted.

## T1a — the CSP duplicate does not come from where the ticket says

**The ticket's diagnosis was wrong, and so was my question to Ali.** I asked which policy a public
demo should be served under, describing the duplicate as Helmet versus the route. `res.set`
REPLACES, so Helmet's header never survives. The second CSP is **nginx's**:
`nginx/security-headers.conf` is included at server level, there is no `location` for
`/api/public/demo/`, so the route inherits it, and `add_header ... always` appends.

Measured on the live route with a control:

```
curl -s -D - -o /dev/null https://enterprise.colaberry.ai/api/public/demo/zzqq-not-a-real-token
  CSP header count: 2        <- the finding
  X-Robots-Tag count: 1      <- the control, so "2" is real and not an artefact of the read
```

**A consequence that has already landed.** The route names `https://hire.refactored.ai` in
`frame-ancestors` so a published case study can embed a running demo. nginx sends
`frame-ancestors 'self'`. A browser given two CSP headers enforces the intersection, so the
effective value is `'self'` and **that embed cannot work today**. The ticket called the whole risk
latent; half of it has already shipped. Read off the two headers and CSP's intersection rule — I
have not loaded a live case-study page to watch it fail.

So **there is no backend-only fix**, and Ali's answer authorised a direction rather than an nginx
edit. T1 split: the comment correction and a ratchet here, the nginx location block escalated to
`.loop-architect/runs/20261203-tab-guards/escalation.md`, not applied. **This does not close ticket
`10555525817`.**

**The ratchet, after the auditor killed my first version.** I first asserted that
`security-headers.conf` still contains `add_header Content-Security-Policy`. That file is shared
with `nginx/hire-refactored.conf` and keeps the string for ever, because the fix omits the
*include*, not the content — so the assertion would have survived its own fix and then pinned a
stale premise. Replaced with: `nginx/nginx.conf` contains **no** location matching
`/api/public/demo`. Proven by simulating the fix — adding that location makes the assertion fail,
which forces the comment to be rewritten.

**Two traps avoided in this task.** The auditor warned that the probe token
`zzqq-not-a-real-token` **passes** the route's cheap guard `^[A-Za-z0-9_-]+$`, so copying it into a
unit test pulls `Project.findOne` in; the test uses a dotted token the guard rejects. And my first
mount was wrong: the router declares the full path and `server.ts` mounts it at root, so a prefixed
mount matched nothing and **Express's finalhandler answered with its own
`Content-Security-Policy: default-src 'none'`** — a test counting CSP headers alone would have
passed against that while exercising none of this route. The extra header assertions caught it.

## T3 — the hedge cue, with the rule in shipped code

New module `backend/src/services/certPrep/certHedgeCue.ts` (`HEDGE_PHRASES`, `hedgePhrases`,
`hedgePlan`), and `bankHedgeCue.test.ts` over the shipped bank.

**Why the rule is not in the test.** The sibling length guard is strong because it drives shipped
`lengthPlan`; a phrase list living in a test proves only that the test's regex matches a string the
test inserted. The auditor named this and it was right. `hedgePlan` now ships the whole decision,
so a planted hedge exercises the function a future production caller would.

Measured 2026-12-03, controls behaving (a nonsense phrase matched 0 options; `\bthe\b` matched 288
of 297, proving the scan reaches option text; authored + generated + neither sum-checked):

| | |
|---|---|
| Options carrying a hedge | **25** |
| On a distractor / on the correct option | 23 / 2 |
| P(wrong \| hedge) | **0.9200** vs 0.7500 chance |
| Items with the exploitable pattern | **22** — 17 generated, 5 authored |

**A correction to what I told Ali.** I said "18 of the 23 hedging options sit in the generated half"
in the #4671 PR body and on RND-18. Wrong on both counts. `items/index.ts` imports
`GENERATED_ITEMS` without re-exporting it, so a first lookup silently returned `undefined`. The
conclusion holds; the numbers did not.

**No two-sided band, and the reason is in the file.** Only 2 of 25 hedged options sit on a correct
answer, too thin to bound from below. Worse, a tight rate ceiling would punish an improvement:
fixing a hedge on a *correct* answer raises the rate from 23/25 to 23/24. The baseline is the
ratchet; the rate carries only a gross-regression ceiling.

**Mutation-proven in both directions.** Planting a hedge on an unnamed item's distractor failed
*"no item acquires a hedged distractor beyond the named baseline"*, naming `CCARF-D5-07`. Removing
a hedge from a named item failed *"the baseline only shrinks"*, naming `CCARF-D4-01`.

## T4 — the send-window trap

`sendMayaEmailForPurpose` has **no production caller** today. The only compose schedule in the area
is `explorerNightlySequence.ts`, `cron.schedule('20 7 * * *')` — 1:20 AM Central — against a window
of 08:00-17:00 Central. The service's own comment says the refusal is safe because "the next run
inside the window composes the identical body and sends it". **There is no such run.** Wire the send
into that sequence and every message is refused once a night for ever, with a comment reassuring
whoever reads it.

`sendWindowRegistration.test.ts` asserts the invariant instead: a file that registers a cron AND
calls the windowed send must register only crons inside the window. Hour arithmetic is computed
under **both** Central offsets, so a schedule inside the window in January but not in July fails.

**On vacuity, honestly.** Zero files match that description today and a for-all over an empty set
passes. So the arithmetic is tested against fixtures in both directions first, the real nightly
expression is asserted outside the window, and the scan asserts it reached 16 real cron-registering
files and is not matching everything it sees. The scan sees **literal** expressions only; a cron
built from a variable evades it, which the file says rather than implies.

The cycle-1 version asserted "the caller count is zero". That guarded nothing — it passed precisely
while the trap was live — and would have failed somebody wiring the send correctly at 9 AM. Dropped.

## Plan audit

Cycle 1: **9/20 FAIL**. Three dimensions at zero (rollback, iteration caps, handoff) and four
test-design findings, every one of which was a guard that could pass while the thing it guarded was
absent. Cycle 2: **18/20 PASS**. Two dings survived — the visual-HTML deliverable had no task
(added), and T4's overlap (corrected). The auditor also corrected my rollback claim:
`scripts/deploy-prod.sh` runs in registry mode pinning `:sha-$HEAD_SHA` and has no
"redeploy the previous tag" mode, so rollback is `git revert`, wait for the image, deploy again.

I handed the auditor a correction in return: `CCARF-B1` IS in an items file,
`ccarFoundationsItems.ts:132`, outside the `items/` directory, which is why its scan missed it.

## Logged, not done

- **Eight `*-Ali-AI.ts` duplicate files are tracked on main.** `aiOpsScheduler-Ali-AI.ts` is 414
  lines with 8 `cron.schedule` calls, **never imported**, and counted in the generated timer
  inventory — debris inflating the very inventory RND-2 exists to clarify. Belongs in the RND-2 PR.
- `aiOpsScheduler.ts` is **929** lines today, not the 873 its ticket records.
- **The 5 authored hedge items look fixable by pure deletion.** The hedges are trailing
  comma-prefixed clauses, so removing one loses no meaning and needs no authoring, unlike the
  length-cue fixes. Shortening a distractor can flip the length cue, which `bankLengthCue` would
  catch. Not done: it is content editing beyond the audited plan. Recommended as the next step.
- **`planAuthoredOptionLengths` should call `hedgePlan` and refuse its own output.** That is the
  root-cause fix; this PR is the ratchet behind it.

## Not done, by Ali's answer

RND-2 scheduler split. Minting revisions for `CCARF-D4-54` / `CCARF-D5-36`. Re-seeding the 22
production cert revisions containing `judgement`. RND-12 brain content. The nginx CSP location
block (escalated).
