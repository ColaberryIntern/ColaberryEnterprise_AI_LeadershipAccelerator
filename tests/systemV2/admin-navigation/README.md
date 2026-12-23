# Admin navigation E2E (AN3.3)

`adminNavigation.e2e.js` drives the consolidated admin sidebar in a real browser (Edge, via Playwright). It runs 24 checks:

| Scenario | What it proves |
|---|---|
| Entries and tabs | For an owner and two scoped roles (recruiter, revenue), every sidebar entry and every tab in its hub's tab bar opens, the sidebar marks the entry active, and the page is not blank. |
| Old links | Every one of the owner's 54 old sidebar links is accounted for: 49 open inside a hub, 2 open their own new-tab page (the AI Training bridge and Live Studio, outside the shell by design), and 3 go to other sites. |
| Needs you | Each row's badge equals the count the endpoint returned, rows are biggest first, hub badges add up to the total, every row opens its queue, and a role with no queues sees no group and no badge. |
| Clean | No uncaught page error on any in-shell page. |

## Run it

From the repo root, against any production build of the frontend:

```
BUILD_DIR=frontend/build PW_PATH=<path to node_modules/playwright> node tests/systemV2/admin-navigation/adminNavigation.e2e.js
```

The script serves the build on `127.0.0.1` itself and answers every `/api` call in the browser with stub data, so it needs no backend and no database, and nothing can be sent. A `BASE_URL` that is not plain-http localhost is refused (`../lib/localOnly.js`, exit 2), and so is a missing build.

Exit codes: `0` every check passed, `1` a check failed, `2` refused or could not set up.

## Notes

- Old pages render with empty stub data, so some show their own "Something went wrong" card. The script lists them in a NOTE line and does not fail on them, because that card comes from the page's data, not from the navigation.
- There is no CI job for `tests/systemV2`; run this locally before shipping a navigation change.
