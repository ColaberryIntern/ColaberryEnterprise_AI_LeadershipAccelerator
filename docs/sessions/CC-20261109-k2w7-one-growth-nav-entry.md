# CC-20261109-k2w7 — Admin nav: one Growth Journey entry, not two

- [x] Remove the duplicate Explorer Growth nav entry and keep the route reachable
  - Date: 2026-12-01
  - Session: CC-20261109-k2w7
  - What changed: `frontend/src/components/Layout/adminNav.ts` drops the `/admin/explorer-growth` nav link and classifies the path in `UNLISTED_PATH_SECTIONS` as `campaigns`; `frontend/src/components/Layout/__tests__/fixtures/navGroups.pinned.json` drops the pinned path; `frontend/src/__tests__/adminNavExplorerGrowth.test.ts` rewritten to assert the entry is gone AND the route is still classified.
  - Verification: 4 nav suites, **50 tests pass**. **Mutation-tested both halves**: re-adding the nav link fails 3 tests, dropping the `UNLISTED_PATH_SECTIONS` row fails 3 tests, control and restore both 50/50 with `git status --porcelain` empty. Frontend typecheck, build and the full frontend suite are CI gates on PR #4606.
  - Notes: run standalone under ts-jest because the worktree has no frontend `node_modules` and `npm install` in a worktree prunes the main install. These modules import nothing outside themselves and contain no JSX, which is what makes that possible. PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4606

## The ask, and what was actually left to do

Ali, looking at the admin sidebar: *"Explorer growth and growth journey should be 1 and broken down by brand."*

They were **already one page**, which is the finding that shaped the change. `/admin/explorer-growth` has not rendered the old page since the merge: it renders `ExplorerGrowthRedirect`, which forwards to `/admin/growth-journey` whenever the master flag is on, and `GROWTH_JOURNEY_ENABLED` is `true` in production. All 14 tabs on the merged page have a real component in `TAB_VIEWS`; nothing falls through to the "not built yet" panel. Six of them render Explorer's own surfaces, brand-scoped.

So the only thing wrong was the sidebar showing two links onto the same workspace. One line of nav, not a merge.

## The half that would have broken production

Deleting the link is the obvious half. The dangerous half is silent.

`sectionForPath` resolves against `ALL_LINKS`. Remove the link and it returns `null` for `/admin/explorer-growth`, and `ProtectedRoute` then computes:

```
allowed = section ? canSection(section) : !isScopedRep
```

which **bounces every scoped identity following an old bookmark** — off a path the API would have served, and away from the flag-off fallback to Explorer's own page.

The fix is an `UNLISTED_PATH_SECTIONS` row pinning the path to `campaigns`, which must match the backend's `PATH_SECTION` row for `/api/admin/explorer-growth` (`mgmtSectionPaths.ts:81`) or the two gates drift apart. `/admin/brands` is already in that list for exactly this reason: it is also a redirect.

This was found by reading `sectionForPath`'s implementation before editing, not by CI.

## Brand breakdown: what is true and what is not

Worth recording, because the ask said "broken down by brand" and the answer has two halves.

- `growth_journey_enrollments` carries `brand_id` and `tenant_id`, so the journey side is genuinely brand-scoped.
- `explorer_journey_profiles` (**1,304 rows** in production) carries **no brand, tenant or program column at all**. Explorer is single-brand by construction, and AD-1 forbids altering those tables. So Colaberry Training shows the full population and other brands show an honest empty state rather than one brand's rows under another's name.

Also changed since the merge shipped: `tenant_memberships` went from **0 rows to 54**, so brand selection now resolves instead of being refused. The redirect's "no memberships, omit the brand" path is no longer the one that fires.

## Running the test caught a bug in the test

The first version of the rewritten suite asserted `NAV_GROUPS.find((g) => g.section === 'campaigns')` and then checked that group's links. It failed: **more than one group carries `section: 'campaigns'`**, so `find` returned the wrong group and the assertion saw an empty list.

That would have failed in CI rather than passing wrongly, so nothing was at risk. The useful part is that it was only visible by running it, in a worktree where "frontend tests are a CI gate" was the standing assumption. The standalone ts-jest config is what made a local run possible, and it is cheap precisely because these nav modules import nothing and contain no JSX.

The assertion now asks the whole nav rather than one group, which is both stronger and immune to the duplicate-section problem.

## CI caught a consumer I did not search for

Worth recording because the miss was in my search, not my reasoning.

Before editing I grepped for the path in `frontend/src/__tests__` and `frontend/src/components/Layout` only, found three files, and changed those three. CI then failed one suite: `components/campus/hq/__tests__/hqBuilding.test.tsx`. **The Campus HQ building derives its floors and rooms from `NAV_GROUPS`**, so a room IS a nav link, and that test hardcoded the Marketing floor's five doors including `/admin/explorer-growth`.

The behaviour is correct, not a regression: the floor had two doors into the same room and now has four doors instead of five. Only the expectation needed updating.

Re-grepping the **whole** `frontend/src` afterwards found 29 references, of which exactly two could break:

- `hqBuilding.test.tsx`, fixed here.
- `adminOs/domains.ts`, which lists `/admin/explorer-growth` in a domain's `absorbs` and derives its sections with `sectionForPath`. **It did not break, because of the `UNLISTED_PATH_SECTIONS` row** - the same row that keeps bookmarks working also keeps this resolving to `campaigns`. Had the link simply been deleted, this would have silently dropped a section from the domain as well.

Everything else was an `/api/admin/explorer-growth` service path (unchanged and correct), a comment, the redirect itself, or the redirect's own tests.

The lesson is narrow and reusable: **when removing a nav entry in this repo, grep the whole frontend, not the nav directories.** The nav is an input to the Campus HQ model and to `adminOs/domains.ts`, neither of which lives anywhere near `components/Layout`.

## Not done here

- **Merge is Ali's click.** Branch `workstream/one-growth-nav-entry`, PR #4606.
- A merged frontend change is **not live until the image builds and nginx is redeployed**.
- `ExplorerGrowthPage`, the `/admin/explorer-growth` route and every `explorer_*` table are untouched. Reversal is re-adding one line.
