# CC-20261109-k2w7 — Maya automation, PR 1 of 3: the evidence step

Date: 2026-12-04

Basecamp: https://app.basecamp.com/3945211/buckets/7463955/todos/10577160484

## What was asked

Ali, 2026-12-04, after watching the first real sends go out:

> I would like to know the schedule of how she sends out her messages. I don't want her sending
> out messages less than 5 minutes a part. No jumbo sending

and then:

> I want to be able to setup the automation controls here where I can set the score on a slider to
> where you don't need approval to send the emails. How far they are spaced a part. The velocity of
> the queue based on an email every 3 days which makes a rule that can't send out 1 person an email
> 3 days apart unless it's a response. Add all the controlls I would need to trust the automation. I
> should be able to click and see also past emails that have been sent and all the reasoning and
> explanation etc... for everyone just as I see when I open now.

Offered three sequencings, he chose **"Earn it: evidence, then shadow, then live"**. This is PR 1,
the evidence step. Nothing in it can send without his click.

## The measurement that produced the pacing rule

He was right from the data. The four messages that had gone out by then left at 17:40:43, 17:45:07,
17:45:39 and 17:46:22 UTC: gaps of **4m24s, 32s and 44s**. Three of the three gaps were under five
minutes. Nothing in the system had an opinion about that, because approval was the only gate and a
reviewer clicking through a queue paces at the speed of reading, not of sending.

## What changed

| File | Change |
|---|---|
| `backend/src/services/maya/centralTime.ts` | NEW. Central-time clock, calendar day and day bounds, computed from the real zone rules. |
| `backend/src/services/maya/outboundPacing.ts` | NEW. The four pacing rules, measured against what has actually been delivered. |
| `backend/src/services/maya/outboundConfidence.ts` | NEW. The composed confidence percentage and every input behind it. |
| `backend/src/services/maya/outboundHistory.ts` | NEW. Decided messages, who decided them, and the real gap between deliveries. |
| `backend/src/services/maya/outboundAutomationControls.ts` | NEW. Every control that governs whether a message reaches a person, with its honest state. |
| `backend/src/services/maya/mayaOutboundQueue.ts` | Pacing checked in `approveOutbound`, before the claim. Four new refusals. |
| `backend/src/routes/admin/mayaOutboundRoutes.ts` | Pacing refusals answer 429. Confidence and a pacing preview on the detail read. |
| `backend/src/routes/admin/mayaOutboundHistoryRoutes.ts` | NEW. Two GET routes: the history, and the controls. |
| `backend/src/routes/adminRoutes.ts` | Mounts the new router, below the section gate. |
| `frontend/src/services/mayaConsoleApi.ts` | Types and two readers for the new surfaces. |
| `frontend/src/components/admin/agentDetailV2/ConfidencePanel.tsx` | NEW. The percentage with its inputs. |
| `frontend/src/components/admin/agentDetailV2/PacingNotice.tsx` | NEW. Whether this click will work, and the whole schedule. |
| `frontend/src/components/admin/agentDetailV2/OutboundHistoryPanel.tsx` | NEW. The clickable history. |
| `frontend/src/components/admin/agentDetailV2/AutomationControlsPanel.tsx` | NEW. The controls, including the disabled slider. |
| `frontend/src/components/admin/agentDetailV2/AgentOutboundTab.tsx` | Wires the four panels in; a decided message gets no decision controls. |

## The rules, and which are instructions versus assumptions

| Rule | Value | Where it came from |
|---|---|---|
| Minimum gap between any two sends | 5 minutes | Ali, by number |
| One person's own cadence | once per 3 days, replies exempt | Ali, by number |
| Daily ceiling | 25 per Central day | **Assumption.** Chosen so it binds only when something has gone wrong. |
| Send window | 8:00 to 19:00 Central | **Assumption.** The render cron runs at 1:20 AM Central; without a window the first approval of the morning could reach somebody at 1:30 AM. |

The reply exemption is scoped to the per-person cadence **only**, which is exactly what he said and
nothing more. A reply is still subject to the gap, the ceiling and the window. That is the one
judgement call in the build and it is flagged rather than buried.

## It refuses. It never defers, and it may never learn to

The obvious design holds a too-early message and releases it when the gap has passed. That design is
banned in this module, in a comment, with the reason: a thing that sends a message later, without a
person clicking at that moment, is a timer that sends mail. That is
`approvalRequestTimeoutJob.ts`, which approved every expired pending row on a fifteen-minute cron
and replayed **851 DMs to 52 students** between 7 Oct and 12 Nov 2026, one student 37 times.

A pacing refusal leaves the row exactly as it was: `pending_approval`, undecided, nothing claimed.
The reviewer is told the clock time at which the same click will work. The check sits **before** the
claim for that reason; after it, a too-early click would park the message in `sending`, which this
module never recovers from on its own, and the message would be lost rather than delayed.

## What the confidence score actually reads, and why that is the finding

Measured read-only against production on 2026-12-04:

- Every Governor decision behind a message Maya has queued or sent scores **e=0..7, i=0..1, f=0**,
  on axes whose observed maxima across 5,914 decisions are **82, 52 and 29**.
- All 5,914 decisions are `mode = shadow`. **None** involved a model (`ai_involved = false`).

So an honest composition reads **low** for everything in the queue today. That is the finding, not a
defect in the formula: the people the brain has picked so far have almost no recorded engagement.
`outboundConfidence.test.ts` pins it, so a later change that makes those inputs read comfortable
breaks a test rather than quietly flattering the system.

An unrecorded input is **dropped from the weighted mean**, not scored zero, and a message with
nothing recorded gets **no percentage at all** rather than 0%. `Number(null)` is 0, so the
alternative asserts "no engagement" about somebody we simply have no reading for.

## Two real defects, found by the new tests before anything shipped

1. **The Central day boundary was an hour wrong on both DST transition days.**
   `centralDayBounds` took the offset at the *current* instant and subtracted it from wall-clock
   midnight. Read from the afternoon of 2026-03-08, Chicago is on CDT, so midnight came out as
   05:00Z when the day really began at 06:00Z — the clocks do not go forward until 2 AM. Wrong the
   other way on 2026-11-01. Fixed by correcting the first guess against what the clock actually
   reads there. The two transition days now measure 23 and 25 hours, which is correct.

2. **A delivery timestamp in the future made the 5-minute floor stop existing.**
   The gap used `Math.abs`, so a skewed host clock or a bad backfill read as an enormous gap and
   sailed through the floor, for as long as that row was the most recent one. Now clamped at zero: a
   future timestamp reads as "sent just now" and refuses. `CLAUDE.md`'s Failure-First list names
   "process clock skewed" as a condition every feature must be broken against; this was that case.

## The slider is drawn, disabled, and says why

Three options, and the two rejected ones are worse. Leaving it out does not answer the question Ali
asked, which is what controls exist. Drawing it as working teaches the reader that the panel lies,
and the threshold would be a number chosen blind: the confidence score has **five** human decisions
behind it, which predicts nothing. The shadow record in PR 2 is what turns it into a number worth
setting.

No route accepts a threshold. `mayaOutboundHistoryRoutes.access.test.ts` reads the route file to
assert it declares only GET.

## Verification

- `backend` `tsc --noEmit` with `NODE_OPTIONS=--max-old-space-size=8192`: **exit 0, 0 errors**, and
  proven to be reading the new files by planting `const CONTROL_PLANTED_ERROR: number = '...'` in
  two of them, confirming both were reported by file and line, then removing them and re-running
  clean. Without the heap flag it exits 134 with zero diagnostics, which is an OOM that reads
  exactly like a pass.
- `backend` jest, `src/services/maya` + `src/routes/admin` + `src/config` +
  `src/services/explorerGrowth/drafts`: **224 suites passed**, 3,755 tests, 4 skipped, 1 suite
  skipped. Read from the `Test Suites:` line, not only `Tests:`.
- The new suites carry **positive controls** so the absence assertions cannot be vacuous: pacing has
  "a quiet system at noon Central allows the send", confidence has "strong inputs produce a high
  percentage", history has "it really does return the rows", and each source-scan test asserts the
  comment-stripping is load-bearing before asserting what the code does not contain.
- **The dark-launch guard caught my own comment.** `outboundAutomationControls.test.ts` originally
  spelled out a sub-flag property name inside a comment explaining why not to read one. That guard
  is a raw text scan which reads comments, so it failed the file. Fixed by rewording the comment,
  **not** by adding the file to the guard's exemption list.
- `frontend`: **not verifiable in this worktree.** There is no `frontend/node_modules` and there must
  not be (installing there prunes the main tree), so `npx jest` resolves the root Jest, which cannot
  transform these files. CI runs `react-scripts test` from `frontend` and is the only authority for
  the frontend suites and the frontend typecheck. Two suites are included for it: a new
  `ConfidencePanel.test.tsx`, and the updated `AgentOutboundTab.test.tsx`.

## The no-bulk-approve property, re-pinned for two tables

`AgentOutboundTab.test.tsx` defended "exactly one control per queue row, and it is Open" by counting
`tbody button` across the screen. There are now two tables on that screen, and that count would pass
while an approve button sat on a queue row as long as the totals lined up. Both tables now carry a
test id and the counts are scoped, plus a new case asserts the history table's only row control is
also Open. Strictly stronger than before, not weaker.

## Not done here

- Auto-approve itself. No threshold is read, no setter exists, and nothing can send without a click.
- The shadow record (PR 2) that would show whether the confidence score predicts Ali's own decisions.
- `AgentOutboundTab.tsx` is now 401 lines, over the 300-line soft target and under the 500 hard
  ceiling. It is the next split candidate; splitting it in this PR would have moved the markup the
  control-counting test reads in the same change that added a second table, which is the wrong order.

---

# The "Upcoming" category (same PR)

Ali, 2026-12-04: *"Can we have an upcoming category too"*.

## I measured production before building it, and the measurement changed the build

The obvious panel lists the un-queued drafts under the word "upcoming" and stops. Measured
read-only against production, that would have been false.

| Measurement | Result |
|---|---|
| Explorer drafts not in the approval queue | **54** passing the copy gate, **23** refused by it |
| Already in the queue (so correctly excluded, not double-counted) | **1** |
| Drafts ever written in UTC hour 7, the nightly render's cron hour | **0 of 78** |
| Hours drafts were actually written in (UTC) | 3, 11, 12, 13, 15, 16, 17, 23 |
| Oldest 29 drafts | decision dates **2026-08-31 / 09-02**, written **2026-10-31 to 11-02** |

**The nightly render has never produced a draft in its life.** Its entry point refuses unless the
draft-render feature is on, and that feature is deliberately unset, so every draft in the database
was produced by somebody running a render by hand. The oldest 29 are hand-run backfills of
decisions that were two months old when they were drafted.

And nothing will pick them up later: a draft reaches the queue only inside the run that creates
it (and only while Explorer sending is on), the renderer skips any decision that already carries a
draft, and a run only ever looks at its own date. Nothing revisits yesterday.

## So the panel leads with that sentence

"Upcoming" here means **prepared, not scheduled**. The first thing on the panel is whether
anything moves these along without a person, because a screen printing 54 rows under the word
"upcoming" and saying nothing else would be asserting a pipeline that does not run. Three honest
tiers:

1. **Drafted and waiting (54)** — passed the copy gate, not queued. Age is a column, and anything
   over a fortnight is called out, because at that age the draft describes a person's situation as
   it was rather than as it is.
2. **Held by the copy gate (23)** — with the gate's own sentences inline. These are not waiting on
   approval; they are waiting on the copy or the rule.
3. **Decided, with no message written** — a per-day count, not a list of rows.

## No row control, deliberately

Two reasons rather than an omission. There is no detail read to open, because
`GET /api/admin/maya/outbound/:id` serves the approval queue and by definition nothing here is in
it, so a button would 404 on every row. And this is the surface most likely to grow a "queue this"
button, since a list of ready drafts beside a nearly empty queue is an obvious invitation;
promotion belongs to the render path, which has a gate on it. Both the service test and the route
test assert that nothing promoting, approving or sending is even imported.

## BREAK list for this slice

| Broken under | What happened | Hardening |
|---|---|---|
| Two approvals sharing one `composed_by` | A `LEFT JOIN ... IS NULL` would multiply one draft into two identical rows and inflate the count on screen. The join key is a composed string, not a declared FK with a unique index. | `NOT EXISTS`, which cannot multiply whatever the data looks like. A test pins that no `LEFT JOIN` appears. |
| A fourth draft status added later | An exclusion list (`status <> 'explorer_draft_superseded'`) would silently admit it. | The two statuses are named positively, from the shared constants. A test pins that no exclusion form is used. |
| A draft written in the future | A negative age would sort it as the newest thing on screen and make `oldest_age_days` a lie. | Clamped at zero, with a test. Same clock-skew case as the send gap. |
| Nothing prepared at all | `oldest_age_days: 0` would read as "something was drafted today". | Null, with a test. |
| A day whose drafted count exceeds its decided count | The shortfall would contribute a negative number to the total. | Clamped per day, with a test. |
| A malformed `quality_gate` blob | Reading as "no reasons" is fine; reading as "it passed" is not. | Reasons are parsed defensively and the screen says "no reason recorded". A passing draft never shows the gate notes it auto-fixed, which would make a fixed nit look like the reason something is stuck. |
| A reordered screen | Nine tests clicked `tbody button`, the first row control **anywhere** on the page. That worked only because the queue table happens to render first. | Scoped to the queue table via `firstQueueButton()`. Strictly stronger, and it is why adding a third panel did not quietly repoint those tests. |

## Verification

- **My own control test failed first, correctly.** The comment-stripping control used the phrase
  "approval queue", which the module prints in a real string the screen shows, so it could never
  be absent after stripping. Replaced with a phrase that exists only in the commentary. That is
  exactly the false negative a control is for, and it was mine.
- **backend `tsc --noEmit`** with the heap flag: **exit 0**, proven live by planting
  `const CONTROL_PLANTED_ERROR: number = '...'` in the new service, confirming it was reported by
  file and line (`outboundUpcoming.ts(296,7): error TS2322`), then removing it and re-running clean.
- **backend jest** over `src/services/maya`, `src/routes/admin`, `src/config` and
  `src/services/explorerGrowth`: **301 suites passed**, 5,196 tests, 35 skipped, 2 suites skipped.
  Read from the `Test Suites:` line.
- **frontend: not verifiable in this worktree**, as before. CI is the authority.

## CI caught four things my local run could not, and all four were mine

The local run passed 301 suites, which was true and insufficient: it covered four subtrees, not the
whole backend, and the frontend is not checkable in this worktree at all. CI on `4565ae226` failed
four gates.

| Gate | What it caught | Why local could not |
|---|---|---|
| Frontend typecheck | `mayaErrorMessage(err)` takes two arguments, not one. | No `frontend/node_modules`, and there must not be one. |
| Frontend typecheck | `firstQueueButton()` returned `Element \| undefined` where the click helper takes `Element \| null`. | Same. |
| Backend unit tests | The **typography lint**: an em dash in product copy at `AgentOutboundTab.tsx:385`, `" — decided by X"`. It was introduced by this PR's FIRST commit and had never been reported, because that commit's backend suite was still pending when I last looked. Now `", decided by X"`, which is house style. | I ran four subtrees; this lint lives in `src/services/content`. |
| Test-file typecheck | `UpcomingRow as Record<string, unknown>` is a cast TypeScript is right to reject, in the test asserting there is no `body`. Cast through `unknown`. | I ran `tsc -p tsconfig.json`, not `tsconfig.test.json`; test files are a separate frozen-baseline gate. |

Re-verified after the fixes: typography lint **passes**, both new suites pass (69 tests), the real
test-file gate reports **"baseline matched exactly, in both directions"** so the new file is no
longer carrying an error, and backend `tsc --noEmit` is exit 0.

The lesson worth keeping is the second row of that table: **"301 suites passed" is not "the suite
passed"** when the command named four directories. The honest local claim is the one with the
scope in it.
