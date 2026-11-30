# CC-20261124-b4rk — R8 Phase 1: email threads as evidence, by declaration

Basecamp todo: R8 — https://app.basecamp.com/3945211/buckets/7463955/todos/10470892551

Ali's own capability inventory had already corrected this ticket's premise in a comment: the
mail is mirrored by three live transports, so R8 is a **linking** job, not an ingestion build.
That left one real question — which threads are evidence — and measuring the live mailbox
answered it decisively.

## The measurement that settled the design

115,572 messages in 70,896 threads, 1,777 MB on disk. Excluding robot senders, internal mail
and known tooling, then ranking what remains **by volume**, the top counterparty domains are:

> Equifax alerts, Bank of America alerts, ProductHunt, Nextdoor, Amazon, RetailMeNot,
> TripAdvisor, Priceline, Instagram, Walmart, Temu, and a dozen newsletters.

**Not one of the top 25 is a revenue counterparty.** Any relevance heuristic built on volume,
recency or reply rate would fill the evidence spine with marketing mail — and would do it while
looking like it was working, which is the failure mode R5 was built to avoid.

The correspondence that *does* matter is small and specific, and it is all there:

| Counterparty | Threads | Latest |
|---|---|---|
| Bonfire (gov portals) | **409** | 2026-11-30 |
| OpenAI | **141** | 2026-11-25 |
| Microsoft partner | 39 | 2026-11-24 |
| Anthropic | **26** | 2026-11-30 |
| Texas Workforce | 10 | 2026-11-17 |

And of 70,896 threads, only **915** are two-sided human conversations at all. So the honest
universe of "the correspondence behind a deal" is about 1% of the mailbox, and a human declares
which part of it counts. Same rule as R5, with a stronger case for it.

## The privacy decision

The ticket said to decide explicitly what Ram can see before this ships. **Ali decided on
2026-11-30: metadata only** — subject, counterparty, date span, message count. No body text,
for anyone, ever.

That is not a convention in this build, it is enforced in three independent places:

1. **The spine cannot hold a body.** `ensureEvidenceLinkSchema.ts` declares
   `FORBIDDEN_CONTENT_COLUMNS` (`body`, `html`, `raw`) and a test fails if such a column ever
   appears.
2. **`describeThread` is the only thing that produces displayable text**, and it is never given
   a body — `IngestibleThread` has no body field. Breaking the rule here would mean changing
   the type and the function together, which is a visible act.
3. **The declaration table has no column that could hold one.**

### Two exclusions a declaration cannot override

Checked *before* the declaration map, because neither is a relevance question:

| Refusal | Why it is absolute |
|---|---|
| `personal_mailbox` | The same table mirrors Ali's hotmail and personal Gmail — **6,314 messages**. Enforced on the provider column rather than by asking people to be careful. |
| `sensitive_sender` | **1,618 messages** from banks, bureaux, the IRS and payroll processors. Nobody would declare Equifax as a revenue counterparty, which is exactly why this is a hard block: the failure it guards is a mistyped domain declaration, and the cost of that mistake is a data-protection incident rather than a wrong number. |

### And one thing deliberately *not* excluded

**Robot senders are not blocked.** Bonfire's portal mail arrives from a no-reply address and
*is* the government submission record — the largest genuinely relevant set in the mailbox.
Blocking machine senders would have thrown it away. Whether automated mail from a declared
counterparty counts as evidence is precisely the judgement a declaration exists to record.

## Decisions worth recording

- **`email_thread` and `corresponded` already existed** in the spine's unions, and the
  drill-down already renders the label. Written in advance for this ticket; nothing added.
- **Run history is shared, declarations are not.** `revenue_ingestion_runs.source_system` is
  free text and was designed to carry more than one ingester, so R8 writes `'email_thread'`
  rows to it. But `ContainerKind` is a **closed** union and R5's matcher reads every row of its
  declaration table — sharing that table would hand R5 rows it has no meaning for, which is the
  shape of the `evidence_links` collision. So R8 gets `revenue_email_counterparties`.
- **`RunOutcome`'s write boundary widened to `unknown[]`.** R5 writes a `todoCount`, R8 a
  `threadCount`. Forcing one into the other's type would mean calling a thread count a todo
  count — a small lie a later reader would believe.
- **`observed_at` anchors to the thread's FIRST message.** The link is idempotent on
  `(source_system, source_id, initiative_type, initiative_key)`, so a later reply never
  rewrites the stored date. Anchoring to the last message would have made it a fact about when
  a cron first saw the thread rather than about the deal.
- **A wholesale free-mail declaration is reported, not honoured**, so one careless entry cannot
  sweep in thousands of threads — while the named individual at that domain stays declarable as
  an address.
- **Bounded by default:** a 500-link cap and a 540-day lookback. The mirror reaches back years
  and the Revenue Room is about live revenue.

## A gap R8 exposed, and closed

`unlinkEvidence` has existed since R3 **with no caller at all** — no route, no UI. So nothing
in the product could undo a wrong link of any kind, including R5's 256 Basecamp links. The
ticket's third Done-means ("Ali can unlink a thread that was matched wrongly") therefore needed
building, and the new endpoint is deliberately **source-system agnostic**: an email-only unlink
would have left that gap open for everything else. It requires a written reason, because an
unlink is a human overruling the machine and R3's rule is only auditable if the human said why.

## A hazard named rather than hidden

`/api/admin/commercialization/*` maps to section `revenue`, while inbox surfaces map to
`inbox_content` — a section **deliberately withheld** from management admins
(`ADMIN_EXCEPT_INBOX`). An email surface under the commercialization prefix is therefore
reachable by identities explicitly denied the inbox. That is survivable only because of the
metadata-only rule and the two data-level exclusions above, and it is written into the
controller and the route file so the next person finds it where they will look. The protection
is in the **data**, not the route — a route can be re-mounted by someone who does not know why
it was where it was.

## Verification

| Gate | Result |
|---|---|
| New unit tests | **41 passed** (2 suites) |
| Backend revenue suites | 42 suites, **851 passed** |
| Backend `tsc --noEmit` | 0 errors in R8 files |
| Test-typecheck ratchet | No new errors from R8 files (5 pre-existing failures, all missing-dependency files) |
| Timer inventory | Regenerated after `server.ts` shifted the cron lines |
| Typography ratchet | Green |
| Mutation check | **6 of 6 guards caught** |

### The mutation that escaped first time

Appending arbitrary text to a link's `notes` passed all 41 tests, because every assertion on it
was `toContain`. Nothing would have stopped a later change putting message text in the one
field that is displayed — the single failure this feature exists to prevent. `title` and
`notes` are now asserted by **exact equality** in both suites, and the link's key set is pinned
too. Widening either has to break a test and be argued for, which is what reversing a recorded
decision should cost.

## Not in this phase

- **The declaration panel.** Counterparties are declared through the API; the browser panel is
  Phase 2. Linked threads already appear on the drill-down timeline, because the frontend
  already carries an `email_thread` label.
- **Per-bid gov declarations.** Bonfire is declared against the partner hypothesis because one
  domain serves every bid. Declaring against `gov_bid` UUID keys needs a per-bid signal that
  the thread metadata alone does not carry.
- **Outbound mail.** `inbox_emails` is inbound-only — the Gmail sync query is `-in:sent`, load
  bearing against a 2026-07-14 self-reply loop. So a linked thread is one side of the
  conversation, and the message count says "messages received", not "messages exchanged".
