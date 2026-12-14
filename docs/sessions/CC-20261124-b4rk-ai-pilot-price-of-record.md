# CC-20261124-b4rk — AI Pilot price of record

- Date: 2026-12-11
- Session: CC-20261124-b4rk
- Branch: `workstream/govern-ai-pilot-price` (off `origin/main` @ `11799f1bf`)

## Why

An audit of pricing governance on 2026-12-11 reported three live defects. Two did not
survive verification; one did.

| Reported | Verdict |
|---|---|
| The retired $4,500 offer is still shipping | **False.** The only live occurrence in the deployed bundle is the claims registry's own `pricing.retired.4500` record, `DO_NOT_PUBLISH` with `approvedRoutes: []`, which never renders. `AlumniChampionPage.tsx` links to `/pricing` rather than quoting a figure, and `CorporateSponsorshipKit.md` is imported by nothing. The registry's `evidenceSource` still named that page, so the record was stale, not the code. |
| The repo contradicts itself on the word "free" | **Not a defect.** The two rules are correctly scoped differently: TWC §807.172(d) follows the career school, and Colaberry Enterprise is not governed by TWC (Ali, 2026-11-14). A sweep of enterprise surfaces was performed on 2026-11-14 and had to be reverted. Not touched. |
| The $2,500 AI Pilot price is governed by nothing | **Real.** Ten hand-typed literals across two components serving four routed, live pages, with no constant, no registry key and no database row. Nothing in the build would have caught one page disagreeing with another. |

## What changed

- `frontend/src/config/claimsRegistry.ts`
  - Added the `pricing.aiPilot` claim: `VERIFIED`, `live`, route-scoped to the four
    `/ai-pilot*` routes declared in `App.tsx`, evidenced by a live probe.
  - Added `AI_PILOT_PRICE`, derived through `publicClaim()`. It exists because four of the
    ten occurrences are `seoDesc` / `description` meta strings, and a React element cannot
    live inside a meta tag — so `<Claim>` alone could not cover the surface.
  - Corrected the stale `evidenceSource` on `pricing.retired.4500`, which named a page that
    no longer holds the figure.
- `frontend/src/pages/AIPilotLandingPage.tsx`, `frontend/src/pages/AIPilotVerticalPage.tsx`
  - All ten literals now read `AI_PILOT_PRICE`. Zero dollar figures remain in either file.
- `scripts/checkPriceAgreement.js`
  - New surface check `checkAiPilot()` with three independent failures: the claim must be
    publishable (so the `priced on a call` fallback can never ship as the live state), the
    export must be derived rather than typed, and neither page may type a dollar figure.
  - Ten new self-test cases driving the same regexes the real run uses.
- `frontend/src/config/__tests__/claimsRegistry.test.ts`
  - Five tests: publishable, wording matches the record, renders on all four routes, does
    not leak onto `/pricing`, and degrades to a phrase rather than a stale number.

## Verification

- `node scripts/checkPriceAgreement.js --self-test` → **35/35 cases pass** (was 25).
- `node scripts/checkPriceAgreement.js` → clean; `ai pilot: 2 page(s) read the price from
  the claims registry`.
- Mutation check (run against the committed tree, see below) — each of the four guard
  conditions was broken in turn and the guard failed on each.
- `tsc --noEmit` and jest: **run by CI on the PR**, not locally. This worktree has no
  `node_modules` and installing one inside a worktree prunes the main checkout's, so the
  authoritative gates are the CI checks on the pull request.

## Not done, deliberately

- No price was published or changed. `$2,500` is the figure already live on the site; this
  change governs where it is written, not what it is.
- The `$2,500` readiness audit discussed separately collides with this published pilot
  price. One number, two offers — flagged for Ali, not resolved here.
