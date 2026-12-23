# Admin navigation E2E (AN3.3)

`adminNavigation.e2e.js` drives the consolidated admin sidebar in a real browser (Edge, via Playwright). It runs 29 checks:

| Scenario | What it proves |
|---|---|
| Entries and tabs | For an owner and two scoped roles (recruiter, revenue), every sidebar entry and every tab in its hub's tab bar opens, the sidebar marks the entry active, and the page is not blank. |
| Old links | Each of the owner's 54 old sidebar links is checked for what it is: 49 in-shell pages open inside a hub with their entry active; 2 new-tab pages (AI Training, Live Studio) resolve to their own routes and are offered as new-tab tabs; the external My Day link is offered as a new-tab tab; the 2 live lists (Agents, Contracts) show their row and the row opens. |
| Needs you | Each row's badge equals the count the endpoint returned, rows are biggest first, hub badges add up to the total, every row opens its queue, and a role with no queues sees no group and no badge. |
| No crash from this build | Every page that shows an error card is replayed 3 times on a build of main with the same stub. The run fails if main never shows a card there, or if the page's frame title is there on main but missing on this build (what a crash in the hub wrapper or the shell looks like). |
| Clean | No uncaught page error on any in-shell page. |

## Run it

From the repo root, with a build of this branch and a build of main (the release before it):

```
BUILD_DIR=<this branch's build> BASELINE_BUILD_DIR=<main's build> PW_PATH=<path to node_modules/playwright> \
  node tests/systemV2/admin-navigation/adminNavigation.e2e.js
```

To build main without touching this checkout, add a worktree at `origin/main` and run `CI=true BUILD_PATH=<dir> npx react-scripts build` in its `frontend/`. Borrow the packages with a directory junction to this checkout's `node_modules`; never `npm install` in a worktree.

The script serves both builds on `127.0.0.1` itself and answers every `/api` call in the browser with stub data, so it needs no backend and no database, and nothing can be sent. A `BASE_URL` that is not plain-http localhost is refused (`../lib/localOnly.js`, exit 2), and so is a missing build or a missing `BASELINE_BUILD_DIR`.

Exit codes: `0` every check passed, `1` a check failed, `2` refused or could not set up.

## Why a baseline build

The stub answers every API with empty data, so about 30 pages (32 across the three identities in the current run) show their own "Something went wrong" card, and several throw a different message on each visit, depending on which answer lands first. Those cards come from the pages' data, not from the navigation, and they look the same on main. Replaying each one on main is what separates them from a crash this build causes. A page whose own layout crashes on the stub on both builds (no title on either) is judged only on main showing a card too; the closing NOTE line names those pages. Checked by planting a throw in the hub wrapper for two hubs: the run fails on every page of both.

There is no CI job for `tests/systemV2`; run this locally before shipping a navigation change.
