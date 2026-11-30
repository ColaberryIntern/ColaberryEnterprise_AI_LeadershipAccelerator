# CC-20261124-b4rk — R5 Phase 1: Basecamp todos onto the evidence spine

Basecamp todo: R5 — https://app.basecamp.com/3945211/buckets/7463955/todos/10470892475

## What this phase is actually about

The ticket reads as plumbing: "pull todos, comments and vault PDFs into the spine, idempotent,
scheduled, with a recorded last-sync in the UI." Measured against the repo and production, most
of that plumbing already existed:

| Piece the ticket asks for | State before this phase |
|---|---|
| Idempotent linking | **Already done.** `uq_revenue_evidence_links_source_initiative` on `(source_system, source_id, initiative_type, initiative_key)`, with `linkEvidence` doing `ON CONFLICT DO NOTHING` and a follow-up read to tell "already linked" from "a human unlinked this". |
| Never resurrect a human's unlink | **Already done.** The unique index covers unlinked rows, so a cron run conflicts and cannot undo a correction. |
| Todos available to read | **Already done.** `bcSyncService` mirrors them into `ops_bc_todos` every two minutes: 8,368 rows across 56 projects, measured 2026-11-29. |
| A recorded last-sync | **Missing.** `bcSyncService` keeps its last-sync in memory, so a restart erases the only evidence a sync ever happened. |
| Which todo belongs to which initiative | **Missing, and this is the whole ticket.** |

I told Ali earlier in this session that the idempotency key had to be added. That was wrong: I
had queried `pg_constraint`, which does not list plain unique *indexes*, and that is exactly what
it is. Corrected in the session before building.

## The decision that mattered

A title matcher was the tempting build and would have been wrong in the way this ladder keeps
finding things wrong: invisibly. A wrong link does not look like a bug, it looks like evidence.
Ram opens a hypothesis, sees forty linked items, concludes the bet is being worked, and nobody
can tell which forty are real.

So **nothing is linked unless a Basecamp container has been declared as belonging to an
initiative.** A todo in an undeclared container is reported as unmatched with its container
named, never guessed at. Coverage became a number on the screen instead of a thing to hope about.

**The seed is three containers out of 56 projects, deliberately.** Reading the project list, it is
obvious that "Middlesex Glass - AIA billing automation", "Salem Glass - Takeoff pilot and ERP
modernization" and "ShipCES - Autonomous Brokerage" are live client engagements, and genuinely
unclear whether any is a "paid 90-day accelerator" pilot in the sense the C0.1 register means —
which is the exact question `hypothesis_paid_accelerator` is a bet about. Ali knows. Source code
asserting it on his behalf is the invisible-wrong-link failure again. The three seeded entries are
the ones whose justification is in the container's own name:

| Container | Initiative | Confidence |
|---|---|---|
| todolist 10378253083 "Frontier Lab Partnership - Anthropic & OpenAI" | `hypothesis_partner_delivered` | 0.90 |
| project 47477101 "Anthropic Partner Network - 10-Person Onboarding" | `hypothesis_partner_delivered` | 0.90 |
| project 17200971 "TWC" | `hypothesis_workforce_funded` | 0.75 |

Everything else is offered to Ali as a ranked proposal in the Revenue Room, and his assignment is
stored — so extending coverage is a decision in a browser, not a deploy.

## The second half: an empty timeline can now be interrogated

R3 already distinguished a missing table from an empty one. It could not distinguish an empty one
from one the ingestion failed to fill, because nothing recorded that the ingestion ran. Both
rendered an identical, confident "measured zero".

`revenue_ingestion_runs` is append-only and the drill-down now reads it. When nobody can show
that the linker has ever completed cleanly, every initiative's note says so instead of claiming a
measured zero. The precedence is tested directly in `noteForView`: an absent spine keeps its own
explanation (the larger fact), a populated timeline gets no caveat at all (a warning beside real
evidence trains people to ignore the warning), and an empty *roster* of gov bids never defers,
because `gov_qualifications` is not something the ingestion feeds.

## What shipped

- `backend/src/services/revenueRoom/basecampInitiativeMap.ts` — the declared map and the pure matcher. Todolist beats project (finer grain is the more specific claim). Trashed todos refused before the map is consulted; `is_dismissed` deliberately ignored, because dismissing a row from the ops queue is a statement about Ali's attention, not about whether the work happened.
- `basecampTodoIngestionPlan.ts` — the run decided before anything is written, so it can be asserted on directly. `observed_at` is the todo's Basecamp creation time, never run time.
- `basecampTodoIngestion.ts` — the orchestrator. Makes **no Basecamp calls**; reads the mirror.
- `revenueIngestionService.ts` — run records and the stored map.
- `db/ensureRevenueIngestionSchema.ts` — `revenue_ingestion_runs`, `revenue_ingestion_container_map`.
- `controllers/revenueIngestionController.ts` + 4 routes under `requireAdmin`.
- `EvidenceIngestionView.tsx` (pure) + `EvidenceIngestionPanel.tsx`, wired into the Revenue Room.
- `revenueRoomDrilldown.ts` — `ingestion` on every path, `noteForView` precedence.
- Cron at `:17` hourly, **OFF by default** (`R5_INGESTION_CRON`). This estate runs three scheduler instances, so a new cron fires three times per tick; linking is idempotent so that cannot corrupt the spine, but it would write three run rows an hour and make the panel's history unreadable. The manual trigger is the live path until Ali enables it on one instance.

## Verification

| Gate | Result |
|---|---|
| New backend tests | 50 pass (matcher 24, plan 14, orchestrator 12) |
| Drill-down suite | 31 pass (was 22; +9 for the note precedence) |
| Controller tests | 21 pass |
| Frontend render tests | 16 pass |
| Backend typecheck (TS 5.7.3, matching `package.json`) | 0 errors in R5 files; control error planted and caught first |
| Test-file typecheck ratchet | no R5 file flagged |
| Frontend typecheck | 0 errors in R5 files |
| Copy ratchets + timer scan | 53 pass |
| American spelling | 412 files, 0 findings |
| Timer inventory | regenerated: 128 to 129 sites, ten server.ts lines shifted by +2, one new entry at `17 * * * *` |
| Frontend production build | **could not run locally.** `node_modules` here is a junction into the main checkout and the install is incomplete (`bootstrap-icons`, `@dnd-kit/*` are declared deps that are absent). The failure is `src/index.tsx:22`, a file this change does not touch. Installing into a junction would corrupt another tab's tree, so it was not forced. CI is the authority on this gate. |

## Shipping ladder

Built, tested, typechecked. **Not merged, not deployed, not verified live.**

Also worth flagging: **R28 merged at 22:37 UTC today but is not deployed** — registry mode needs
a published image for the merge commit.

## What this phase does NOT do

- **Comments.** The reader exists but is private, single-page and capped at 20 items. Phase 2.
- **Vault PDFs.** Genuinely net-new: no backend service can read a Basecamp vault today, the endpoints exist only in script-land. Phase 3.
- **Gov bids.** Their keys are `delivery_project_id` UUIDs that exist only in the database, so there is no enumerable list to declare against. The gov initiative is also the one that is already fed, holding all 123 of the spine's existing links. Its own phase.
- **Fix the coverage.** Three declared containers out of 56 projects is roughly 256 of 8,368 todos. That is the honest starting point, not the finish line, and the proposal list is the queue.
