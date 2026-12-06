# CC-20261109-k2w7 - Explorer welcome: governed, deliberately not queued

**Date:** 2026-12-06
**Branch:** `workstream/explorer-welcome-governed`

---

## The task, and what investigation changed about it

The carried-over task read "route `explorer_welcome` through the governed composer."
Mapping the current state first turned up something that changed the task, so it is
worth recording plainly.

**Two unrelated things share that name.**

1. `explorer_welcome` is a `MayaEmailPurpose` and a frozen template in
   `services/maya/mayaEmailService.ts`. It is **dead code.** The only function that
   reads it, `sendMayaEmailForPurpose`, has no caller anywhere outside its own
   tests. No cron, no route, no lifecycle hook.
2. What a new Explorer **actually receives** is a different email entirely:
   `sendPortalWelcome` with `template: 'explorer'`, which renders
   `buildExplorerWelcomeHtml` and sends **directly through Mandrill**. It never
   writes a `maya_outbound_approvals` row and never consults a capability mode.

So "route it through the governed composer" had no single meaning. Routing the dead
template somewhere would have produced a second, weaker welcome alongside the one
that already sends.

## The blocker that decided the design

**The live Explorer welcome email IS a login credential.** `sendPortalWelcome` mints
a fresh `portal_token` on the enrollment and the body of the email is that magic
link.

Consequences of queueing it, which is what the task as written asked for:

- a person who signed up could not sign in until somebody approved the message
- an undecided queue row **expires after seven days**
  (`mayaOutboundQueue.ts`, `OUTBOUND_EXPIRY_DAYS`), so an unattended row means that
  person **never receives a sign-in link at all**

**Decision, Ali, 2026-12-06**, choosing between queueing it and governing it in
place: **govern it, do not queue it.**

## One correction I made to my own recommendation

The option as I first wrote it said "bring it under the kill switch, consent gate,
quiet hours, copy guards and the `sendEmail` mode check, but keep it sending
immediately." Two of those contradict the last clause, and I said so before writing
code rather than discovering it in review:

- **the `sendEmail` capability mode check** cannot gate this. That capability sits
  in `review` in production (`mayaPromotion.ts`, `DEFAULT_STATES`), so gating
  delivery on it would stop every welcome email until `sendEmail` reached `live`,
  which is the exact lockout the decision avoids
- **quiet hours** cannot gate this either. Somebody who signs up at 11 PM needs to
  sign in at 11 PM

A **marketing opt-out gate** is absent for the same family of reasons:
transactional mail carrying the means of access is not advertising, and honouring a
marketing unsubscribe would lock a person out of an account they just created.

All three absences are written into the new module's header as things not to "finish
later", because the next person to read this code will see a governed path missing
three guards and reach for them.

**The kill switch does still apply**, upstream in `guardedSendMail`. A full stop has
to mean a full stop.

## What is actually enforced

The copy screen reuses `bannedCopyIssues`, the shared matcher, rather than growing a
second one that would drift. Today that rule set is the Texas Workforce Commission
rule behind `FREE_WORD_RULE` (40 TAC 807.172(d)).

**The live template was checked first and is already clean.** This guard locks in a
good state; it is not fixing a live violation, and it would be dishonest to present
it as one.

### Where each surface is gated, and why they differ

| Surface | Gated | Why there |
|---|---|---|
| Rendered body | **CI**, `explorerWelcomeCopyIsClean.test.ts` | It is a fixed, reviewed template. The honest place to check a constant is the build. |
| Subject | **Runtime**, report-only | The caller already holds it, so screening it costs nothing and invents no second render. |

Screening the body at send time would mean rendering it a **second** time inside the
screen, then screening that private copy while a different render goes to the
recipient. That is precisely the `messageValidatorService` defect this workstream
already paid for, where the caller computed a verdict and discarded it.

### Report-only at runtime, on purpose

`screenWelcomeCopy` returns findings and never blocks. A copy guard able to refuse
delivery would be a **third** way to lock a new signup out of their own account, over
a word choice. CI is where a bad word stops the change; production is where it gets
reported. The runtime call is also wrapped, because the screen throws on an empty
rule set by design, and a signup must not fail for a wiring bug.

## The two traps the HTML stripper is built around

Both measured, not imagined:

1. **Attributes are dropped with their tags.** Our own approved campaign UTM
   `myfreeaiclass` lives inside hrefs. A word-boundary match does not fire inside
   `myfreeaiclass`, but a link such as `/free-class` **would** match on the hyphen,
   and a URL is not advertising copy. A guard that reports our own links is a guard
   somebody switches off.
2. **Entities are decoded BEFORE matching.** The template writes `You&#39;re`, and
   `&nbsp;` is used as a space. Left encoded, `for&nbsp;free` has **no word boundary
   in front of "free"** and the rule misses it silently. This is an evasion that
   happens by accident, not by malice, and it is the one I would have shipped
   without a test for it.

## Changes

| File | What |
|---|---|
| `services/welcome/welcomeCopyGovernance.ts` | NEW, 180 lines - the screen, the HTML stripper, and the header recording the three deliberate absences |
| `services/welcome/sendPortalWelcome.ts` | the report-only subject screen, wrapped so it cannot fail a signup (343 to 383 lines, under the ceiling) |
| `services/welcome/__tests__/welcomeCopyGovernance.test.ts` | NEW - 17 tests |
| `services/welcome/__tests__/explorerWelcomeCopyIsClean.test.ts` | NEW - 7 tests, the CI gate on the shipped template |

`emailService.ts` was deliberately **not** touched: it is 3,219 lines, far over the
500-line ceiling, and CLAUDE.md requires splitting a file over the ceiling before
adding code to it. Every change here lives in files that are under it.

## Verification

- **24 new tests**, 2 suites, including controls that the screen does **not** flag a
  word inside a link, does not false-positive on `myfreeaiclass`, and **does** still
  fire when the banned word is really present
- **159 passing across 11 welcome-related suites**, 0 failures
- `tsc --noEmit` exit 0. An empty tsc output has read as a false pass in this repo
  before, so a type error was planted in the new file to prove the compiler reads it:
  `welcomeCopyGovernance.ts(153,9): error TS2322`, exit 2, then restored and the
  control confirmed gone
- Test-file typecheck gate: **399 errors across 140 files, matched exactly, in both
  directions** - the new test files add none

### Mutation testing: 7 of 7 caught, no survivors

| Mutation | Result |
|---|---|
| M1 - attributes NOT dropped, raw markup screened | **CAUGHT**, 6 failed |
| M2 - `&nbsp;` left encoded (the accidental evasion) | **CAUGHT**, 1 failed |
| M3 - body never screened at all | **CAUGHT**, 6 failed |
| M4 - numeric entities left encoded | **CAUGHT**, 1 failed |
| M5 - empty rule set reports clean instead of throwing | **CAUGHT**, 1 failed |
| M6 - the SHIPPED template carries the banned word | **CAUGHT**, 1 failed |
| M7 - script/style CONTENT kept | **CAUGHT**, 1 failed |

M6 is the one that matters most: it proves the CI gate would actually fire if
somebody edited the real template badly, rather than passing forever on a screen
that had quietly stopped matching.

## FOUND BUT NOT FIXED: the welcome dedupe is a read-then-write race

Reported here rather than fixed, because fixing it properly needs its own phase.

`alreadyWelcomed(email)` (`sendPortalWelcome.ts`) **reads** `communication_logs`,
then the function sends, then it **writes** the log row. Two concurrent signups for
the same address - a double form submit, a retried webhook - both pass the read and
**both send a welcome email, each with a different `portal_token`**.

The file's own comment already admits the second half of the problem: if the log
write fails, "it costs the idempotency guard its memory for this address."

CLAUDE.md's Idempotency section calls this class of thing a production defect rather
than fragility, and it is right to. A correct fix is a unique-index-backed claim
taken **before** the send, not a read. That is additive schema work with the
established `ensureXxxSchema` lazy-table pattern, and it deserves its own ticket,
tests and PR rather than being smuggled into a copy-guard change.

**Blast radius today:** one duplicate welcome email per racing pair, each carrying a
valid sign-in link. Both links work, so it is a confusing-but-not-locked-out
outcome, which is why it is a defect to schedule rather than an incident.

## What this does NOT do

- nothing here sends anything, changes a flag, or writes to production
- the dead `explorer_welcome` Maya template is still dead, deliberately. Giving it a
  trigger would add a second welcome email next to the one that works
- the standard (non-Explorer) welcome body is not CI-gated. Its builder lives in
  `emailService.ts`, which cannot be imported in a test without pulling in
  transporter construction, and cannot be edited without splitting a 3,219-line file
  first
