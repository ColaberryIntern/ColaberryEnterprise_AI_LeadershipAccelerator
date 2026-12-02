# CC-20261109-k2w7 — Maya's send plumbing: replies, opt-out, quiet hours

- [ ] Three fixes to the path every Maya email takes, before the nurture programme has an audience
  - Date: 2026-12-02
  - Session: CC-20261109-k2w7
  - What changed: `mayaOutboundDelivery.ts` gains `isMayaEmailRow` and sets Maya's reply-to on
    rows she SENDS; `mayaEmailTransport.ts` replies to the Mandrill inbound domain instead of the
    envelope `from`, and sets `List-Unsubscribe` when given a URL; new
    `services/maya/mayaEmailFooter.ts` appends a plain-text postal address and signed opt-out
    link; `mayaEmailService.ts` attaches that footer at compose time and defers a `live` send
    outside the shared business-hours window.
  - Verification: see below. **Not deployed.**
  - Notes: PR pending. The audience question (Q1) is still unanswered and nothing here depends
    on it.

## What Ali asked

2026-12-02: *"Fix all that and then produce me more emails."* "All that" is the Brain break
(shipped separately, #4632) plus the three gaps the 30-day simulation surfaced. This is the three
gaps.

Every one of them is on the path that **already** carries Maya's live Open House campaign, not
only the nurture programme. They were worth fixing before the programme has an audience, not
after.

## 1. A reply to Maya went to a mailbox nobody reads

`deliverOutboundRow` set a reply-to for two families, `maya_reply:` (her answer to an inbound
message) and `explorer_growth:`. The third family, `maya_email:<purpose>` — the messages she
**sends** — got none, so a reply went to the envelope `from`, which is
`env.emailFrom` = `info@colaberry.com` in production. Nothing watches it and Maya's memory never
reads it. A person answering an email that opens *"Hi, I'm Maya, an AI assistant on Colaberry's
admissions team"* was writing into a void.

The live path had the same hole one layer down and for a different reason:
`mayaEmailTransport.sendMayaEmail` set `replyTo: from` **explicitly**. So both the approval path
and the direct-send path needed fixing, and finding only the first would have left live sends
broken.

**Not a blanket fix.** `gov-proposal-studio-self-heal` and `send_document` rows also pass through
`deliverOutboundRow` and are not Maya's. Stamping her reply-to on those would put her name on
mail she did not write and route its answers into her memory, so this is a predicate on
`maya_email:` and a test pins that those two still carry none.

**This changed a deliberate assertion.** `mayaOutboundDeliveryReply.test.ts` read *"any other row
is delivered exactly as before: no reply-to"* and asserted precisely the broken behaviour. It was
a containment test written when reply-to was added for the other two families; it froze the
defect rather than describing a decision. Both the test and the file's header docblock now say
what is true and why it changed.

## 2. No unsubscribe of any kind — and the obvious fix was the wrong one

Maya's emails carried no opt-out. That is a CAN-SPAM problem, not a nicety.

The obvious fix was to run her body through `campaignEmailWrapper.wrapEmailHtml`, which the
campaign, Open House and Explorer Growth emails all use and which already ends in an unsubscribe
line. **That would have broken a standing rule.** Maya's body is plain text (C122, restated in
`mayaEmailTransport`'s own docblock, and the reason that transport passes `text:` and no `html:`).
Wrapping it would turn every short note from a named person into a marketing-shaped HTML
document.

So the requirement is met in the register the message is already written in: a plain-text footer
with the postal address and a signed link, plus the `List-Unsubscribe` header for the
machine-readable half that Gmail's own unsubscribe button reads. Three routes out: the header,
the link, the words.

**The bug caught while writing it.** The first version signed the link over `sendTo`, the address
mail actually goes to. `unsubscribeController` verifies the signature against **the lead's own
email as stored in the database**, so any send under a test-mode redirect would have produced a
link that failed verification every time — a broken opt-out on exactly the sends being tested. It
signs `req.recipient` now, and a test asserts the signature is rejected for a different address.

Attached at **compose** time, before the ledger claim, the approval queue and the send, so all
three carry identical bytes. Attaching it at delivery would mean Ali approves one message and the
recipient receives another. It is idempotent on a marker, because a replay re-composes the body
and two postal addresses in one email is a defect a real person would see.

## 3. Quiet hours, and where the guard has to sit

The nightly sequence composes at `cron.schedule('20 7 * * *')` with **no timezone**, so 07:20
UTC, so **1:20 AM Central**. In `review` mode that is fine and arguably right: the queue is full
before Ali's morning. In `live` mode it would land a cold email on somebody's phone at 1:20 in
the morning.

The load-bearing detail is **where** the guard sits: **before the ledger claim**. A guard placed
after it leaves a claimed row with no send, so every later attempt returns `already_recorded` and
the email is never sent again — a silent, permanent drop, strictly worse than sending at a rude
hour. Nothing is written when it fires, so the next in-window run composes the identical body and
sends it. Two tests cover exactly that, one of them replaying the same ledger across a deferred
run and an open one.

It uses `isWithinSendWindow({})`, the window the campaign scheduler already honours (08:00–17:00
America/Chicago, Monday to Friday), rather than a second definition of business hours. That
helper fails **open** on a timezone error; that is its existing behaviour and is left alone.

### A flake I introduced and had to remove

The first version called `isWithinSendWindow` directly. The existing suite has a
`describe('live sends once and records the outcome truthfully')` block asserting
`outcome: 'sent'` — which, with a wall-clock guard, passes during the working day and **fails at
2 AM or at a weekend**. It passed when first run only because it was a Wednesday morning. CI runs
at every hour, so that is a flake waiting for a Saturday.

So the window is injected through `MayaEmailDeps.withinSendWindow`, pinned open in the harness
and closed in the quiet-hours tests. Injection alone would prove the branch works while hiding
whether production consults a clock at all, so there is a **control**: two tests take the real
`isWithinSendWindow` with `jest.setSystemTime` and assert closed at 02:00 CST, open at 10:00 CST,
and closed at 10:00 on a Saturday.

## What is NOT done

- **Not deployed.** Backend, so it needs an image build. Merged is not deployed.
- **Live mode would now never send on the current schedule.** The only cron that composes these
  fires at 1:20 AM Central, which the guard closes. In `review` mode — where Maya is — nothing
  changes, because review queues rather than sends. If `live` is ever switched on, that cron has
  to move inside the window first. Flagged rather than silently rescheduled: changing a nightly
  job's time is a runtime behaviour change that should be a decision, not a side effect of a
  footer fix.
- `mayaEmailService.ts` was **516 lines before this change**, over CLAUDE.md's 500-line hard
  ceiling. The new logic went into its own module (`mayaEmailFooter.ts`) rather than into that
  file, so it grew by comments and a call rather than by a feature, but the ceiling is still
  breached and the split is still owed.
- Nothing was sent, activated or switched on. No `GROWTH_JOURNEY_*` flag was touched.

## Follow-up: the Test-file typecheck gate caught 6 errors the unit tests could not

`CI / Test-file typecheck` failed on #4635 after the first push:

```
src/services/maya/__tests__/mayaEmailService.test.ts: NEW file with 6 type error(s).
```

"NEW file" is the ratchet's wording for a file absent from `scripts/testTypecheckBaseline`
(`checkTestTypecheck.js`) — it carried zero debt before, so any error at all reads as new, and
the ratchet refuses to let one be baselined.

All six came from three lines of the footer block, two diagnostics each:

```
TS2532 Object is possibly 'undefined.'
TS2493 Tuple type '[]' of length '0' has no element at index '0'.
```

The harness declares the transport stub as `jest.fn(async () => ({ outcome: 'sent', ... }))` —
**no declared parameters** — so `send.mock.calls[0]` is typed as the empty tuple and
`[0].body` does not compile. Jest did not care: at runtime the call is recorded with its real
argument, so all three assertions passed while the types said the read was impossible. This is
exactly the gap the test-file typecheck exists to close.

The file already carried the right idiom one assertion earlier
(`(h.send.mock.calls[0] as unknown as [{ recipient: string }])[0].recipient`). Three new call
sites needed it, which is CLAUDE.md's rule of three, so it is a named helper rather than three
inline casts:

```ts
function sentBody(send: jest.Mock): string {
  return (send.mock.calls[0] as unknown as [{ body: string }])[0].body;
}
```

**Verification:** the failing CI run is itself the control — it named all six diagnostics with
line and column, proving the file is inside `tsconfig.test.json` and that the gate reads it.
Re-run locally with the same invocation the CI script uses
(`node --max-old-space-size=8192 node_modules/typescript/lib/tsc.js -p tsconfig.test.json`;
the 8192 MB heap is not optional — below it tsc dies and reports zero problems). The four
affected suites still pass: 4 suites, 74 tests.
