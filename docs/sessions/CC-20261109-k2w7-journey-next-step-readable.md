# CC-20261109-k2w7 — Journey card: make the next step fit to be read by a caller

- [x] Stop printing the Governor's audit string on the card, label every action, and omit a decision that means do not act
  - Date: 2026-11-30
  - Session: CC-20261109-k2w7
  - What changed: `journeySummaryTypes.ts` drops `reason` from `nextStep`; `journeySummaryData.ts` stops selecting `d.reason`, replaces the `actionLabel` map with `Record<ExplorerActionType, string | null>` covering all 13 actions, returns null for `WAIT`, `SUPPRESS_CONTACT`, a null action and an unknown code, logs an unknown code as a `ContractViolation`, and assembles `nextStep` only when a label exists; `journeySummaryComposer.ts` prints the action and the date and nothing else.
  - Verification: `npx jest` on the four journey-summary suites → **Test Suites: 4 passed, Tests: 51 passed** (11 new tests here plus 1 composer test). **Five mutations, each killed**, with a green control run before and after and `git status --porcelain` empty at the end: labelling `WAIT` again failed 3 tests, returning "Follow up" for a null action failed 2, selecting `d.reason` again failed 1, printing anything after the action failed 1, and dropping the `&& stepAction` guard failed 3. `tsc --noEmit` reported only a planted control error, then 0 problems. `checkTestTypecheck.js` baseline matched. `secret-scan.js`, `lint-route-auth.js`, `lint-explorer-copy.js` pass.
  - Notes: found by looking at what the cards actually say, not at the code. Three defects, one path, and none of them visible today for a reason that is itself the headline. See below.

## Why no card has a next step, measured

Read-only on production, 2026-11-30:

| Fact | Value |
|---|---|
| Decision rows | 612 across 153 enrollments |
| Oldest / newest | 2026-08-24 / **2026-09-02** |
| Days since the newest | **89** |
| Inside the composer's 30 day window | **0** |
| `EXPLORER_GROWTH_OS_ENABLED` | `true` |
| `EXPLORER_JOURNEY_GOVERNOR_ENABLED` | **unset** |
| Rows with `executed = true` | 0, in every row |

So the composer is correct and the writer is dark. The 30 day window is not the bug; it is
the only thing that has been hiding three bugs behind it. The right order is therefore to make
the section fit to read first, and to decide about the Governor second, because switching the
Governor on gives 153 cards a next step immediately.

Of the 153 **newest** decisions per enrollment: 130 `SEND_EMAIL`, 12 `RECOMMEND_LESSON`,
11 `WAIT`.

## The three defects

**1. The audit string was going on the card.** `reason` is written for a replay, not for a
person. The whole stored vocabulary looks like this:

```
state=ACTIVATING | never engaged | dormant (>14d) | campaign=explorer_activation_never_started | consent: can_spam_opt_out
```

The composer printed `${action}. ${reason}`, so a caller would have read internal campaign
keys, a `state=` token and a consent classification off their own screen, plus the words
"never engaged" and "dormant" about the person they were about to speak to. The column is now
not selected at all. Not reading it is a stronger guarantee than reading it and choosing not to
print it, and it means a future reader cannot reintroduce the leak by touching only the
renderer.

The caller-facing "why" already exists as SIGNALS, which comes from `reasonsFor`, described in
this module's own header as the only tested thing in the repo that writes caller-facing
sentences about an Explorer. Writing a second voice for the same facts is what that reuse
exists to avoid, so the reason is dropped rather than translated.

**2. The label map was written against a guessed vocabulary.** It covered `SEND_EMAIL`,
`RECOMMEND_LESSON` and `HOLD`. `ExplorerActionType` has 13 members and `HOLD` is not one of
them, while `WAIT` is and was missing. The fallthrough was `?? action`, so 11 of the 13 real
codes would have rendered as raw uppercase identifiers. `Record<ExplorerActionType, string | null>`
makes a new action a compile error instead.

**3. A null action said "Follow up".** The model's own comment reads "Null means WAIT, still a
recorded decision, not an absence of one." The card therefore told a caller to chase a lead the
system had decided to leave alone: the exact inversion of the decision. `WAIT` and
`SUPPRESS_CONTACT` now produce no next step, and the composer omits the section, which is the
rule it already states for every other section.

## What was deliberately not done

- **The Governor was not switched on.** `EXPLORER_JOURNEY_GOVERNOR_ENABLED` is a production
  environment change, which is an escalation boundary, not an implementation detail. Worth
  knowing for that decision: every one of the 612 rows is `executed = false` and the agent
  registry describes the Governor as deciding and recording only, enqueuing nothing and sending
  nothing, so turning it on writes rows rather than sending anything. The visible consequence
  is that 153 cards gain a next step that two people read before dialing.
- **`DECISION_FRESH_DAYS` was not widened.** Widening it would surface 89 day old decisions as
  "the next step", which is worse than an absent section.
- **Nothing was sent to Kes, Rose or Taiwo.**

## Deploy state, stated honestly

PR #4540 (pool ordering, per sub-account canary) is **merged** into `main` at `97c5d6549`, and
`Build images` succeeded for that SHA, so a published image exists that contains it. Two earlier
`Build images` runs on `main` today were **cancelled** by successive merges, which is the known
registry-mode hazard; this one survived. **Merged and built is not deployed**, and production has
not been deployed from that image in this session.

That is not urgent: the settings row added on 2026-11-29 makes the 73 no-field leads skip, so the
canary only ever fires on a lead in a sub-account that has the field. The ordering fix is defense
in depth for the next field somebody adds, not a live defect.

## Still open

- Kes's per-channel pause rule, still blocked on her re-push: `caller` is NULL on all 1,300 rows,
  so the rule as specified would match nothing and release every paused person.
- The GHL SMS reply webhook still has no authentication or signature check.
- Nothing reads `last_call_reached`, `last_call_outcome` or `last_call_caller`, so a logged call
  still changes nothing downstream.
- 580 of 982 cards carry no email history at all, and the median card is 178 characters. Honest,
  but it is what most calls will look like now that both callers have been told to read it.
