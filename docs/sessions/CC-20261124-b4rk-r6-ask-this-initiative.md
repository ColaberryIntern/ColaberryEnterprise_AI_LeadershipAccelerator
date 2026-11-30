# CC-20261124-b4rk — R6 Phase 1: Ask this initiative (grounded Q&A with citations)

Basecamp todo: R6 — https://app.basecamp.com/3945211/buckets/7463955/todos/10470892501

## The measurement that settled the design

R6 only makes sense on top of a corpus, so the first thing I did was measure the one that
exists. Before R5 ran, the evidence spine held 123 links carrying 8,313 characters — and all of
it was document *titles*. A grounded Q&A surface on that would have refused nearly every
question, correctly and uselessly.

The real corpus was one step away. R5's first production run linked 256 Basecamp todos, and
because `ops_bc_todos` mirrors each todo's body, the retrievable text per initiative became:

| Initiative | Links | Retrievable text |
|---|---|---|
| `hypothesis_partner_delivered` | 199 | **159 kB** |
| `hypothesis_workforce_funded` | 57 | **90 kB** |
| 6 government bids | 1-3 each | ≤3 kB each, titles only |

159 kB does not fit in a model context. That is what makes ranked retrieval genuinely required
here rather than a nicety, and it settled the design without needing to ask anyone.

The gov bids staying title-only is a real limit, honestly reported: R6 will refuse most questions
about them until R5 Phase 3 lands the vault PDF reader.

## Full-text search, not embeddings

The pinned correction on the ticket names the one failure this surface cannot ship with, and it
is worth restating because it is subtle. This repo's only pgvector path
(`intelligence/memory/vectorMemory.ts`) depends on an external Python proxy. When that proxy is
unavailable it stores rows with no embedding and **silently falls back to `ILIKE`**.

A retrieval layer that quietly gets worse is far more dangerous than one that is less clever,
because the answer above it stays exactly as confident either way. Postgres full-text search has
no such mode: it is in the same transaction as the data, it cannot half-work, and its ranking is
reproducible in a test. `vector` *is* installed in production, so a semantic re-ranker stays
available later — but it should arrive with evidence that recall is the binding constraint, and
with a hard rule that a failed embedding call fails loudly instead of degrading.

This is the first full-text search in this repo; there was no existing convention to match.

Proven against live production data before anything was built on it:

| Check | Result |
|---|---|
| Ranking returns the relevant todos | Pass, sensible `ts_rank` ordering |
| A question the evidence cannot answer | **0 rows** — the refusal path fires |
| The same question against a different hypothesis | **0 rows** — no scope leak |
| `" OR 1=1 -- &&& !!!` | Parses to `'1' <-> '1'`, does not throw |

**No index was added, deliberately.** The scan is bounded by one initiative's live links —
hundreds of rows today. A GIN index on `revenue_evidence_links` would be an index added to
another feature's table for no measured gain.

## Five outcomes, because "no answer" is four different facts

The thing this ticket could most easily have got wrong is collapsing every non-answer into one.
They send the reader to different remedies:

| Outcome | What it means | What fixes it |
|---|---|---|
| `answered` | Drawn from evidence, every claim cited | — |
| `refused_no_evidence` | Nothing linked to this initiative at all | Declare a Basecamp container |
| `refused_no_match` | 199 documents, none mention this | Do the work, or ask something else |
| `refused_ungrounded` | A draft came back and failed grounding | Nothing — it was correctly withheld |
| `unavailable` | Upstream unreachable. **Not a refusal** | Wait, or fix the upstream |

A refusal is a claim about the evidence. `unavailable` is a claim about the upstream. Drawing
them the same way would teach people that a timeout means "no evidence".

## How an uncited answer is made impossible

Four independent guards, because on screen an answer assembled from the model's background
knowledge is indistinguishable from one assembled from Colaberry's own records:

1. **The model is never called on an empty context.** Retrieval runs first; zero passages refuses
   before any model call. An LLM handed nothing answers anyway, from itself.
2. **Citations are validated against the passages actually sent.** An invented `[7]` is rejected,
   and so is an answer citing nothing at all — the latter is worse, being indistinguishable from
   general knowledge.
3. **Every figure must appear in the evidence.** Comparison is on digits only, so the model owns
   the formatting (`$1,200`) and the evidence owns the quantity (`1200`).
4. **A database CHECK** (`ck_revenue_room_questions_answer_cited`) refuses to store an answered
   row with an empty citation list, so a future caller that forgets cannot write one either.

A failed draft gets **one repair attempt told exactly what was wrong**, then the answer is
**withheld, not caveated**. A caveat under a paragraph is read as modesty; the paragraph is read
as fact.

## Decisions worth recording

- **The log is `revenue_room_questions`, not `qa_history`.** `qa_history` exists but has no
  initiative columns, no refusal outcome, and is owned by the intelligence orchestrator. Namespacing
  follows the `evidence_links` collision outage: `CREATE TABLE IF NOT EXISTS` protects against a
  second *run*, not a second *owner*, and cannot tell them apart.
- **Refusals are logged too, and they are the more valuable half.** They are a measured list of
  what the spine is missing, and the only honest input to deciding which container to declare
  next. A log of successes only would make the system look complete in proportion to how little
  it was asked.
- **No cost column.** `getInstrumentedOpenAI` already writes `ai_events` with a computed
  `cost_usd`; a second copy would be a second source of truth that disagrees the first time one
  write succeeds and the other does not.
- **Citations store pointers, never passage text.** The evidence lives in the spine and in
  Basecamp. A copy here would rot the moment the original changed.
- **OpenAI, not Claude.** Production has no Anthropic key (`liveChatAgent.ts` records Ali's
  2026-11-23 decision). Putting this surface on Claude means provisioning a new paid key in
  production — Ali's call, not a build detail. Flagged to him rather than assumed.
- **Routes are literal segments under `/api/admin/commercialization/`.** `mgmtSectionGate.ts` is
  deny-by-default, so a new prefix would 403 a scoped revenue identity with nothing explaining
  why; and `/revenue-room/:cardKey` would swallow any new child of `/revenue-room/`.
- **The panel sends `(initiativeType, initiativeKey)`, not `cardKey`.** The drill-down already
  renders that pair. A second card-to-initiative mapping would eventually disagree with the one
  `revenueRoomDrilldown.ts` owns.
- **A refusal returns HTTP 200** with a typed outcome. A 4xx would make the browser treat a
  legitimate finding as a failed request, and teach the reader that refusals are bugs.

## Two defects found by my own tests, and fixed

- **The OpenAI client was imported eagerly**, which pulled `aiEventService` and through it the
  Sequelize model graph calling `Model.init` at load. Merely importing the orchestrator required
  a live database handle, so every rule above was untestable. Now loaded lazily inside the call —
  which also means nothing constructs a client on a request that refuses before the model.
- **The race timer was never cleared** when the model won. Jest caught it as a non-exiting
  worker; in production it would hold the event loop open for the remainder of the budget on
  every request, delaying a clean SIGTERM shutdown.

## Verification

| Gate | Result |
|---|---|
| `tsc --noEmit` (backend) | 0 errors in R6 files, **proven with a planted control error** |
| New unit tests | **2 suites passed, 38 tests passed** |
| Full backend suite | 28 pre-existing failures, **reproduced identically with my edits reverted** |
| Open handles | None; `--detectOpenHandles` clean after the timer fix |

A note on the typecheck, because it nearly fooled me: `npx tsc` in this worktree resolves to the
decoy "this is not the tsc command you are looking for" package, and reports success while
checking nothing. Two readings earlier in the session ("9 errors", then "0 errors") were both
meaningless. The real compiler is `node node_modules/typescript/bin/tsc`, and the `typescript`
package is served through a OneDrive junction whose files hydrate on demand — one run failed
outright with `Cannot find module '../lib/tsc.js'` before the file materialized. Planting a
control error is the only way to know the gate is live. Jest is hoisted to the repo root, not
`backend/node_modules`, so it runs as `node ../node_modules/jest/bin/jest.js` from `backend/`.
