# CC-20261109-k2w7 — CRM deep links: the recorded sub-account, and a link that needs no write token

**Date:** 2026-12-10
**Branch:** `workstream/ghl-crm-deep-links` (off `origin/main` at `eb58956b4`)
**Basecamp:** https://app.basecamp.com/3945211/buckets/7463955/todos/10585845295
**Scope:** `backend/src/services/leads/`, `backend/src/services/ghl/`, `backend/src/services/explorerGrowth/`,
`backend/src/controllers/admin{Lead,Campaign}Controller.ts`, `backend/src/services/campaignService.ts`,
`backend/src/services/settingsService.ts`, `backend/src/models/Lead.ts`, 7 frontend files, 1 migration, 1 backfill script

## How it was found

The ticket asked for CRM deep links in the admin UI. Before writing anything, a read-only readiness probe was run
inside the production container against the real resolver. It came back worse than the ticket described:

| probe | answer |
|---|---|
| `ghlContactUrl('free_signup', <id>)` | **NULL** |
| `ghlContactUrl('open_house', <id>)` | **NULL** |
| `ghlContactUrl('ccpp_winback', <id>)` | **NULL** |
| control: `ghlContactUrl('free_signup', 'short')` | NULL (correctly refused) |
| `resolveGhlCredential(...)` | `no_token` |
| default account location, from the legacy v1 key | `JFWwp8q7l6T12NWTIOKG` |
| school account location, from the legacy v1 key | `ttBtJmxoLwjf18lIvvVD` |

Both locations were resolvable the whole time. The links were gone anyway, because the read path resolved a
**write** credential and no v2 Private Integration Token exists in production yet.

Kes Delele then reported the user-visible half of the same defect by email on 2026-12-09, and again at 10:42 AM CT
on 2026-12-10: `ghl_url` empty on all 104 then 107 rows of the Explorer ranking feed since the 7:05 AM CT run on
2026-12-09, Cora unable to match anyone, all **47** people removed from Rose's Explorer call list (41 restored by
hand on `enrollment_id`, 6 lost), and 61 new people blocked. That feed fills `ghl_url` from this same function.

## The two defects, and who fixed which

**1. A link does not need a write token. FIXED BY ANOTHER SESSION, NOT THIS ONE.** A GHL contact URL is a location
plus a contact id. `ghlContactLink.ts` resolved a full credential and returned null whenever the account had no v2
token, so a read-only link was gated on a write credential.

Session **CC-20261210-lkpa** diagnosed this independently and shipped it as commit **`35d05410a`** at 11:39 AM CT
on 2026-12-10, merged and deployed before this branch was pushed. Verified live in the running container the same
evening, by behaviour rather than by status:

| probe, after their fix | answer |
|---|---|
| `ghlContactUrl('free_signup', <id>)` | `.../location/ttBtJmxoLwjf18lIvvVD/contacts/detail/...` |
| `ghlContactUrl('open_house', <id>)` | the same school location |
| `ghlContactUrl('ccpp_winback', <id>)` | the same school location — **and that is the remaining bug, below** |
| control: malformed contact id | NULL (correctly refused) |

Kes's feed was already working again by then. **This branch does not re-fix it.** Ali's call on how to reconcile,
2026-12-10: *"Rebase and unify on one decision table (Recommended)"*. So the branch was rebased onto their commit,
their incident docblock is carried forward in `ghlContactLink.ts` with their commit and session id named, and all
five cases from their `a link for an account that has no v2 token yet` block survive in the test file,
re-expressed against the real settings seam.

**2. Where someone IS beats where they would go. This is what this branch adds.** Routing policy moves; a contact
does not. When the `alumni`
source group was repointed to School of Data Analytics on 2026-12-08, the 5,481 alumni contacts already written
stayed in Agent Cory AI. A route-derived link opens School, and GoHighLevel answers a contact id that is not in the
requested location with an **empty record rather than an error** — so the link reads as "never synced", which is
the one question it exists to answer.

Sized read-only on production, with controls (an impossible source filter returned 0; the join loses no rows,
1,498 = 1,354 + 144):

| Explorer feed rows | total | with a contact id |
|---|---|---|
| alumni-source (routes to School since 12-08, contacts in Agent Cory AI) | 144 | **90** |
| every other source | 1,354 | 1,006 |

So the restored link is pointing **90 feed rows** at the wrong sub-account. That is the gap this branch closes.

Separately, seven frontend files each hardcoded `const GHL_LOCATION_ID = 'JFWwp8q7l6T12NWTIOKG'` and built the URL
locally, so a training lead and a B2B lead both opened Agent Cory AI.

## The fix

**Schema.** `leads.ghl_account_key`, one nullable `VARCHAR(64)`, recording the sub-account a contact was written
to, plus a partial index `WHERE ghl_contact_id IS NOT NULL`. Additive, idempotent, rollback documented in the file.
Ali's call, taken as a question at the start of the phase because a schema change is ESCALATE-tier: *"Add the
account column (Recommended)"*.

**Resolution.** New `leads/ghlContactLinkBatch.ts` holds the single decision table and resolves a whole page at
once. Precedence: recorded `ghl_account_key` → brand route → source-group route → default account. Cost, whatever
the row count: one settings read for the two route maps, one for the candidate accounts' locations, and a brand
read **only** when `ghl_brand_routes` is non-empty (it is empty in production, so that read does not happen).
It never throws; a failure logs `ghl_contact_links_failed` and returns an all-null map, because a broken CRM link
must not take out the lead list it is attached to.

`ghlContactLink.ts`'s two named functions now delegate to it, so every existing caller is fixed without changing
its call site. `resolveGhlLocationsFor` in `ghl/ghlCredentials.ts` reads every candidate account's location in one
query through a new `getSettingsByKeys`, applying the identical precedence as the single-account path.

**Surfaces wired.** Admin lead list and detail, campaign leads, campaign GHL status, and all three Explorer Growth
read paths. All seven frontend files now read a server-resolved `ghl_contact_url` / `ghl_url`; the hardcoded
constant is gone from `frontend/` entirely. `AdminSettingsPage`'s `?? 'JFWwp8q7l6T12NWTIOKG'` default was removed
too: it made an unconfigured install look configured.

**Explorer Growth batched (2026-12-10).** `explorerPersonLinks.ts` awaited the per-row resolver inside a loop, so
Kes's 107-row feed paid a settings read per row, and resolved from the route rather than the recorded account — for
exactly the alumni population whose route had just moved. Both functions now use the batch resolver;
`personLinksFor` passes the real lead id, and the three Explorer queries select `l.ghl_account_key`, which
`withGhlUrls` strips before the row reaches an API response. Rows without a lead id are resolved under a negative
synthetic id, which `brandsForLeads` discards, so one row can never answer for another.

## Verification

- `leads/__tests__/ghlContactLinkBatch.test.ts`: **24 passed** (new), including the ticket's own success metric —
  the same number of settings reads for 500 leads as for 1.
- `leads/__tests__/ghlContactLink.test.ts`: **21 passed** after the rebase, rewritten off the removed routing seam
  onto the real read seams, carrying forward every incident the old file pinned **and** all five cases from commit
  `35d05410a`'s no-v2-token block, each re-expressed against the settings seam.
- `explorerGrowth/__tests__/explorerPersonLinks.test.ts`: **11 passed** (6 pre-existing, 5 new).
- Every suite touching the changed modules (`explorerGrowth`, `leads`, `ghl`, `controllers`):
  **168 suites passed, 2 skipped; 2,676 tests passed, 35 skipped.**
- Backend `tsc --noEmit`: **clean**, with a planted control (`const __control: number = "not a number"`) first
  proving the new file is actually covered (TS2322 fired, then removed).
- Test-file typecheck ratchet (`node scripts/checkTestTypecheck.js`, the real CI gate):
  **baseline matched exactly, in both directions.**
- **Mutation-tested.** Removing the legacy-key fallback in `locationFrom`, which is precisely the regression,
  failed **15 of 41** tests across both link suites. Removing `if (recorded) return recorded;` failed exactly the
  2 tests that pin the recorded-account rule. File restored from the commit and confirmed byte-identical each time.
- Success metric, with a control: `JFWwp8q7l6T12NWTIOKG` appears **0** times in `frontend/`; control string
  `ghl_contact_url` still found in 6 files, so the grep was looking in the right place.

### Two gates that lied, and how they were caught

1. **The background wrapper reported exit 0 while the command exited 1**, twice. Both the first ratchet run (wrong
   path: the script lives at the repo root, not `backend/`) and the first backend typecheck (a real error) were
   read from their output artifacts rather than their status. The typecheck had found a genuine bug:
   `campaignService.ts` lazily imported `'../leads/ghlContactLinkBatch'` from `backend/src/services/`, which
   resolves to `backend/src/leads/` and does not exist. Fixed to `'./leads/...'`.
2. **The frontend typecheck was aborting before it reached any of my files.** It reported zero errors under
   `frontend/src`, which looked like a pass. A planted control in `AdminLeadsPage.tsx` **did not fire** — the run
   was dying on syntax errors in `node_modules/@types/d3-dispatch@3.0.7`, which uses `const` type parameters and
   needs TS 5.0+ while this repo is on 4.9.5. That package is not a declared dependency and only exists in the
   worktree's **root** `node_modules`; CI's frontend typecheck installs `frontend/` only, which is why `main` is
   green. Moving that one directory aside (a rename, never an `npm install` in a worktree) made the gate run: the
   control then **fired at the planted line and was the only error in any of the seven changed files**. Control
   removed, re-run showed 18 errors, **none in my files**, all pre-existing root-`node_modules` leakage. Directory
   restored and confirmed.

### The cross-tab collision, and what it cost

Two sessions diagnosed the same production incident from opposite ends on the same day and both wrote a fix. The
duplicated work was the write-token half; it was caught before anything was pushed, by diffing the branch's touched
files against what had landed on `main` since the base commit (`main` was 163 commits ahead by then) rather than
assuming the base was still current.

The check that found it is worth keeping as a habit: before pushing a long-lived branch, list the overlap between
the files the branch changed and the files `main` changed since the merge base. Two of this branch's files were in
that overlap, and both were the central ones.

## Deviation logged

Four touched files are over the 500-line ceiling and were **not** split: `campaignService.ts` (1,008),
`adminCampaignController.ts` (683), `adminLeadController.ts` (599), `leadService.ts` (780). All new logic went into
three new modules instead. Splitting a 1,008-line campaign service inside a deep-link change would be a >25%
rewrite, which is ESCALATE-tier.

## Assumptions logged

1. `ghl_contact_url` is snake_case, to sit beside `ghl_contact_id`. The repo also carries camelCase `ghlContactUrl`
   in adminOs and `ghl_url` in Explorer Growth; neither was renamed.
2. The backfill derives each lead's account from a **frozen** copy of the routes map as it stood **before** the
   2026-12-08 alumni change, because that is where those contacts actually are. The frozen map is in the script,
   not read from settings, so a later policy change cannot rewrite history.
3. A NULL `ghl_account_key` is a real state meaning "not recorded", not a missing backfill. The resolver falls back
   to the route, which is exactly the behaviour that shipped before the column existed.
4. The backfill's UPDATE is scoped `WHERE id IN (...) AND ghl_account_key IS NULL`, so a concurrent writer is never
   overwritten.

## Deploy sequence

1. Run `backend/src/seeds/migrations/20261208_add_lead_ghl_account_key.sql` on prod **before** the deploy.
2. Deploy via `scripts/deploy-prod.sh`.
3. `node dist/scripts/backfillLeadGhlAccountKey.js` (dry run, default), read the counts, then `--apply`.

## Not done, and flagged rather than fixed

- **`settingsService.ts` DEFAULTS for `ghl_account_routes` still lacks `alumni`.** The production row overrides it,
  so nothing is wrong today, but if that row were deleted the alumni group would silently route to the dialer
  again. Flagged to Ali on 2026-12-09; awaiting his word rather than bundled in here.
- **A queued outbound message whose own named date has passed is still sendable.** `sweepExpiredMayaOutbound` has
  zero callers anywhere in backend or frontend, and nothing reads a message body for freshness. Separate defect,
  separate decision; raised with Ali, not ticketed without his go.
- **`ghlContactUrl('website', <id>)` returned NULL in production** on the probe run after commit `35d05410a`, while
  the three training sources resolved. Not chased, because this branch replaces that resolution path wholesale and
  its own tests cover the default-account case. Worth re-probing after this deploys; if `website` is still null then
  the default account's location genuinely cannot be established in production, which is a settings gap rather than
  a code one.
- **The two GHL Private Integration Tokens do not exist yet** (BC 10584007787, due 2026-12-09). This change makes
  links work without them. Contact *writes* still wait on the tokens, and Claude may not mint a production secret.

---

## Deployed and production-verified, 2026-12-11

Merged as `2c8548fa2`. Deployed in registry mode at `866d4c51b3c9ae935738bd59caaa336df6a274ca`.

**The image build for my own merge was cancelled**, 103 seconds after it started, because PR #4851 merged behind
it. That is the documented "successive merges cancel the image build" behaviour, and registry mode no-ops without a
published image, so the deploy would have refused. Rather than racing a second build, `866d4c51b3` was confirmed to
contain `2c8548fa2` (`git merge-base --is-ancestor`, with the reverse checked as a control) and its image was
deployed. The honest consequence: this deploy also shipped PR #4851's already-merged work.

### Sequence as actually run

| step | evidence |
|---|---|
| Pre-deploy job check | no started-without-finished markers in 30 min of container logs, 0 error-level lines; the 4 AM report window had passed |
| Migration, before | column absent (0); `control_must_be_one` = 1, `control_must_be_zero` = 0 |
| Migration | `BEGIN / ALTER TABLE / COMMENT / CREATE INDEX / COMMIT` |
| Migration, after | column present, index `idx_leads_ghl_account_key` present, controls unchanged |
| Migration, re-run | both objects "already exists, skipping" — idempotent |
| Deploy dry run | guards passed at `866d4c51`, stopped before Docker |
| Deploy | digests verified against the published images *before* pulling; both containers on the verified image; backend answered in 25s |
| Deploy marker | `ghlContactUrlsForLeads` confirmed inside `backend:/app/dist/services/leads/ghlContactLinkBatch.js` |
| Backfill dry run | 8,623 candidates: 5,525 `default`, 2,088 `cora`, 1,010 `school_of_data_analytics` |
| Backfill applied | wrote 8,623; "still unrecorded" = 0 |
| Written rows | confirmed by querying `leads` directly, not from the script's own output |
| Backfill re-run | 0 candidates, 0 written — idempotent in production |

### What the write actually changed, measured before applying

Every account key was resolved through the deployed resolver *first*, per source, so the direction of the change was
known rather than assumed:

| sources | leads | link before | link after | |
|---|---|---|---|---|
| `ccpp_winback`, `ccpp_alumni`, `alumni` | 5,481 | `ttBtJmxo…` (School) | `JFWwp8q7…` (Agent Cory AI) | **moved** |
| `free_signup`, `open_house`, `popup`, thank-you, `contact`, `catalog_request`, `strategy_call` | 1,054 | unchanged | unchanged | same |
| `apollo`, `ai-pilot-cold`, `website`, `advisory` | 2,088 | no link | no link | same |

5,481 + 1,054 + 2,088 = 8,623, matching the baseline exactly.

**The 5,481 figure was reached four independent ways and agreed each time:** counting alumni contacts in Agent Cory
AI (2026-12-10), predicting from the frozen source-group map, measuring through the live resolver, and counting the
Explorer feed rows whose account changed. That agreement — not the code — is the reason to trust the direction.

### Live verification after the apply

Real production leads resolved through the deployed code: `ccpp_winback` and `ccpp_alumni` → Agent Cory AI;
`open_house` and `free_signup` → School; `apollo` → no link. Control (malformed contact id) → no link.

Explorer ranking feed, the surface Kes reported: **1,095 of 1,507 rows carry a `ghl_url`**, 1,005 to School and
**90 to Agent Cory AI** — precisely the 90 misdirected alumni rows measured on 2026-12-10. Controls: a well-formed
but absent enrollment UUID returns no row, and empty input returns no row.

One control had to be re-run honestly. The first attempt passed a non-UUID string to `personLinksFor`, which threw a
Postgres cast error instead of returning nothing — a type-level guarantee, but not the control that was designed, so
it was repeated with a well-formed absent UUID before being treated as a pass.

### The open question from the section above is now answered

`ghlContactUrl('website', …)` returning NULL was predicted here to be "a settings gap rather than a code one", and
that is what it is: the `cora` account key has no location configured in production, so all 2,088 leads routed to it
resolve to no link. Pre-existing, unaffected by this change in either direction, and now its own ticket:
https://app.basecamp.com/3945211/buckets/7463955/todos/10598417100 (due 2026-12-18).

Deep-links ticket left **OPEN** for review, with the verification recorded on it:
https://app.basecamp.com/3945211/buckets/7463955/todos/10585845295#__recording_10598417054
