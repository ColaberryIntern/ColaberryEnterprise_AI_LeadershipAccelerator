# Session CC-20261124-b4rk — cost panel roster, public exposure and remediation

Workstream: C0.7 (QuickBooks account 4300 reconciliation). This entry is not C0.7 work. It
records a privacy exposure found while looking for a spend figure that did not depend on
accounting, and what was done about it.

Nothing in this file names a person or quotes a pay figure. The repository is public.

## What was found

`backend/src/services/revenueRoom/costInputsSeed.ts` declared the cost panel's roster as a
literal array: 23 real people by full name, each beside a monthly pay figure, 13 of them
carrying a free-text note. Two of those notes recorded that the person had been laid off, with
the date. One carried a real base-pay statement and a real tax-document figure.

- Introduced by `509ccc218` ("Revenue Room: a cost panel, and a gate that is narrower than
  admin"), 2026-11-29 16:16 CT, confirmed an ancestor of `origin/main`.
- The repository was PUBLIC. Anyone could read the file; 10 days elapsed before it was found.
- Scope was confirmed to be this one file. Every sibling in `revenueRoom/` and every file on
  `origin/main` carrying a compensation-shaped field was checked; none pairs a name with an
  amount. The same staff names appear in curriculum, the email signature and test fixtures,
  which is ordinary. Name beside pay was the exposure.

The cost panel's access gate was narrower than `admin` and was correct and working throughout.
It was irrelevant: a public repository has no endpoint to gate, because source is the surface.

## What was done, and what it did and did not achieve

- 2026-12-09, on Ali's instruction: repository visibility set to PRIVATE. Verified from
  outside with no credentials, both the repo page and the raw file returned 404.
- The same day it was confirmed that this did **not** close the exposure. All three forks
  remained public, attached to the parent, and served the commit to an unauthenticated caller
  through GitHub's shared fork object store. Proved by fetching the file with no
  `Authorization` header at the explicit SHA and getting the whole file back. The commit was
  reachable only by its full 40-character SHA and was not discoverable through the forks.
- 2026-12-10: the repository is PUBLIC again (private CI was costed at $200+/mo), and
  `forkCount` is now 0 — taking it private destroyed the fork relationship, which removed the
  fork route at no cost. The file was publicly readable again at `main` until this change.

## The fix in this commit

The roster is no longer in source. `costPeopleRoster.ts` loads it at runtime from the first
source that supplies one: `COST_PANEL_PEOPLE` (inline JSON, for a container),
`COST_PANEL_PEOPLE_FILE` (a path), or `backend/cost-panel-people.json` (gitignored, for local
development). A checkout that was never given a roster reports `not-configured` rather than an
empty roster, so a reader can tell "nobody was told who works here" apart from "nobody costs
anything" — the second is the wrong answer that looks like a right one.

- Date: 2026-12-10
- Session: CC-20261124-b4rk
- What changed: `SEED_PEOPLE` now comes from the runtime loader; the 23-entry literal is gone
  from source along with every name and note. `SEED_LINES`, `SEED_REVENUE` and
  `SEED_ASSUMPTIONS` are untouched — they are company lines, not person data.
- Verification: `tsc --noEmit` clean for every file in this change, proved by planting a
  control type error in `costPeopleRoster.ts` and confirming tsc reported it at the right line
  before reverting. `npx jest cost`: 10 suites, 153 tests, all passing. The extraction was
  proved lossless against the version in git field by field — 23 of 23 entries, amount totals
  equal, 13 of 13 notes preserved.
- Notes: the amounts were not estimated or rounded in the move. Also recorded for honesty: 19
  of the 23 figures were `estimate`, meaning a market band for the role rather than the
  person's actual pay, and the file said so. That does not make publishing them acceptable —
  an estimate next to a real name reads as authoritative — but it is the accurate description.

## Recurrence guard

`__tests__/costSeedCarriesNoPersonData.test.ts` fails if a name literal, a roster entry
literal, a person pay field, or termination language returns to the seed, and if the roster
file stops being gitignored. It also checks every `.ts` file in `revenueRoom/` for the exact
exposure shape: a `name:` literal and a pay amount on the same line.

Its first draft failed twice on itself — on the prose explaining the incident, and on
`SEED_REVENUE`'s cited dollar figures for company revenue lines. Both were the guard being
wrong, not the code. It now strips comments and checks data literals, and asserts that the
stripping did not empty the file, so the checks cannot pass vacuously.

## Still open, and not decided here

1. **Public history.** Removing the roster from `main` does not remove it from the repository's
   public history, and the repository is public. Only a history rewrite or sustained private
   visibility addresses that. There are now zero forks, which makes a rewrite far cheaper than
   it was on 2026-12-09. Ali's call; it is irreversible.
2. **Production needs the roster supplied.** Until `COST_PANEL_PEOPLE` or
   `COST_PANEL_PEOPLE_FILE` is set on the production backend, the panel's people list is
   empty and `PEOPLE_ROSTER_SOURCE` reads `not-configured`. The production database holds
   override rows for 7 of the 23 people, and overrides are applied over the seed rather than
   instead of it, so they do not fill the gap on their own. Setting a production environment
   variable is an environment modification and therefore escalate-tier under CLAUDE.md; it was
   not done here.
3. **Whether staff should be told.** 23 people's pay, and two people's termination dates, were
   publicly readable for 10 days. Not a technical question.
