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

## The panel, and why the drill-down grew one field

Every rule about what the reader is *told* lives in the pure `AskInitiativeView`, not in the
stateful panel. That is forced by the suite: it renders to static markup, where effects never
run and a textarea cannot be typed into, so a rule placed in the panel could only be reached by
driving a browser and would go untested exactly where it matters.

The panel takes `(initiativeType, initiativeKey)` as a prop, and `revenueRoomDrilldown.ts` now
returns the pair it already computed. The alternative was mapping a `cardKey` to an initiative a
second time in the frontend — and `spineTypeFor` exists precisely because a card's `kind` and the
spine's `initiative_type` are separate vocabularies. A second copy would eventually disagree with
the first, and when it did this panel would answer questions about a *different* initiative than
the page around it describes, fluently and with no sign anything was wrong. One field is the
cheaper risk. It is null on a roster shape, where the panel is not drawn: a question answered
from twelve unrelated bids at once would read as a single finding.

Two drawing rules worth keeping:

- **A citation that leads nowhere is the same as no citation.** A `[n]` marker with no source
  behind it renders as plain text, never as a dead link. The service already refuses such an
  answer; this is the second line of defence, and it is tested.
- **Only `unavailable` is red.** Four of five outcomes are findings. A timeout drawn like a
  refusal would teach people that a timeout means "no evidence".

## Verification, second pass

| Gate | Result |
|---|---|
| Backend `tsc` | 0 errors in R6 + drilldown; 9 total, all missing-package |
| Frontend `tsc` | 0 errors in R6 + drilldown; 10 total, all `@dnd-kit/*` missing |
| Frontend view tests | **20 passed** |
| Whole frontend suite | **5,121 passed**; 1 pre-existing `@dnd-kit` suite-load failure |
| Backend revenue suites | **40 suites, 810 tests passed** |
| Banned-copy ratchets | Green on both stacks |
| Mutation check | **13 of 13 guards caught** |

Two more toolchain traps worth writing down, both of which produced a confident false "clean"
before I caught them:

- **The root `node_modules` holds TypeScript 4.9.5**, which cannot parse the `const` type
  parameters in `@types/d3-dispatch` and aborts before checking any of `src`. It reports 9
  errors and checks nothing. The frontend's own `node_modules/typescript` is 5.9.3 and is the
  one to run. A planted control error is what separated the two cases.
- **`ls … | head -1` leaks the `*` suffix** into a path on this shell, so a `node <path>` run
  silently became `MODULE_NOT_FOUND` while my grep for errors reported zero.

## Not done in this phase

- The frontend production build cannot complete in this worktree: `bootstrap-icons` and
  `@dnd-kit/*` are declared in `package.json` but absent from the junctioned `node_modules`, and
  `npm install` here would prune the main checkout. The failing import is the pre-existing one in
  `src/index.tsx`. Environmental, CI-authoritative.
- Gov bids remain title-only, so R6 will honestly refuse most questions about them until R5
  Phase 3 lands the vault PDF reader.
- The scheduled/periodic side of R6 (if wanted) and any re-ranker are deliberately out of scope.

## Production verification found a real defect, and it was the retrieval

R6 deployed cleanly: containers up, backend answering in 25s, the marker
`revenue_room_questions` confirmed inside `backend:/app/dist/db/ensureRevenueAskSchema.js`,
and the table materialized in production with all 14 columns, all three CHECK constraints
and both indexes. That proved the boot-time ensure ran.

Then I asked it a real question, and it refused one it could answer.

| Ask | Outcome | Right? |
|---|---|---|
| "What work has been done on partner onboarding and delivery?" against 199 documents | `refused_no_match`, **0 passages** | **No** |
| "What were the submarine hydroponics quarterly dividends?" | `refused_no_match` | Yes |
| An initiative with nothing linked | `refused_no_evidence` | Yes |

Diagnosed read-only against the live corpus:

- **`websearch_to_tsquery` ANDs every term.** `'work' & 'done' & 'partner' & 'onboard' &
  'deliveri'` matched **0 of 199**. My original production proof used a *two-word* query, which
  is exactly why it passed and why this got through.
- **ORing the terms matched 199 of 199** — the filter stops filtering, and ranking becomes the
  only thing doing work.
- **`ts_rank` is not up to that job.** Its top hit was "Book & sit the official CCA-F", a
  certification exam. Postgres has no corpus-level IDF: `ts_rank` weights a term by frequency
  and position *within* a document, never by rarity *across* them. An English question is
  mostly common words, so the common words win.

The fix computes IDF in SQL, scoped to the one initiative: `ln(1 + N/df)`. Term weights on the
failing question, measured:

| term | df (of 199) | weight |
|---|---|---|
| `deliveri` | 3 | **4.21** |
| `done` | 137 | 0.90 |
| `onboard` | 170 | 0.78 |
| `work` | 173 | 0.77 |
| `partner` | **199** | **0.69** |

`partner` is in every document, so IDF correctly makes it worth almost nothing. The top hit
becomes "Get Colaberry onto the Hands-on with Claude workshop delivery"; the exam todo falls to
fourth; the nonsense control still returns 0 passages, so the refusal path is intact.

**The lesson worth keeping.** Every unit test passed against the broken query, and would have
kept passing, because `sequelize.query` was mocked — a mocked query returns whatever the mock
says, so it can only test the decision logic *around* retrieval, never the retrieval. I wrote
that limitation into the test file myself and still drew more confidence from "38 passed" than
it could support. The only thing that found this was asking a real question of real data.

## A process mistake of mine, recorded

The first mutation run clobbered the fix. The script reverted each mutation with
`git checkout -- <file>`, and the IDF work was still **uncommitted**, so the final revert
discarded it — after which mutations 2 and 3 silently ran against the old code and their
"caught" results were meaningless. `COMMIT before the mutation check` is a rule already written
down in this project, and I broke it.

Redone properly: committed first, then each mutation case re-checks that the baseline survived
its revert before the next one runs.

| Mutation | Result |
|---|---|
| Drop IDF ordering | CAUGHT |
| IDF weight to a raw term count | CAUGHT |
| Regress to the AND form | CAUGHT |

## Deployed, verified, and then a second defect — the more interesting one

The IDF fix deployed and the three production asks were re-run. A1 came back **`answered`**:
12 passages read from 199 documents, 3 citations, 2.9 s, logged. A2 (nonsense) still returned
0 passages; A3 (empty initiative) still refused. The log holds the before-and-after pair for the
same question, which is its own audit trail.

Then I checked one citation rather than accepting the result, and found this:

> "The project *Anthropic Partner Network — 10-Person Onboarding* has 170 todos in progress as
> of 2026-11-29 **[4]**"

Passage 4 genuinely contained that sentence. It was **R5's own declaration note**, stored in the
link's `notes` column. So R6 quoted its own filing decision back as a finding about the
business, with a reference that checked out when followed.

**No guard could catch this.** Nothing was invented, so the grounding check passed; the citation
resolved, so the citation check passed. The failure came through the one door nobody was
watching: what counts as retrievable text.

Measured on production, `hypothesis_partner_delivered`:

| Source of retrievable text | Size |
|---|---|
| Document titles | 8.8 kB |
| Document bodies | 91 kB |
| **Our own linking notes** | **59 kB — 37%** |

And those 199 links carry only **two distinct notes** between them, so the same two sentences
were fed to the model up to twelve times per question, crowding real evidence out of the context
budget.

`notes` is bookkeeping about the link, never content from the document, so it is no longer
retrievable. 123 links have notes and no body and become title-only — but what they lose is our
rationale, and for the government bids among them we genuinely hold only titles until R5 Phase 3
lands the vault reader. Saying so is more honest than quoting ourselves.

The test asserts the **absence** of `l.notes` from the query, not merely the presence of the
right concat, because a right-looking citation to our own bookkeeping is undetectable
downstream. Both restore-the-notes mutations are caught.

### What this says about the verification doctrine

Two defects in this feature, both found the same way and neither findable the other way:

| Defect | What the tests said | What production said |
|---|---|---|
| `websearch_to_tsquery` ANDs every term | 38 passed | 0 of 199 documents matched a real question |
| Our own notes retrieved as evidence | 38 passed | A correct citation to our own filing decision |

In both cases the suite was green and the mock was returning whatever it was told to. The
limitation was written in the test file from the first commit, and I still took more confidence
from the number of passing tests than it could support. Asking a real question of real data is
not a nicety on a surface like this; it is the only check that looks at the thing being claimed.
