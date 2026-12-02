# CC-20261109-k2w7 — Brain tab: "The brain could not be read."

- [x] Fix the branded Brain read and ratchet the confusion behind it
  - Date: 2026-12-02
  - Session: CC-20261109-k2w7
  - What changed: `frontend/src/services/mayaBrainApi.ts` appends the query string to the URL at all three call sites instead of passing it as axios's `params` option; `frontend/src/services/__tests__/mayaBrainApi.test.ts` (new, 9 tests) pins the URL; `frontend/src/services/__tests__/queryParamsUsage.test.ts` (new, 6 tests) ratchets the two-helpers confusion.
  - Verification: 9 + 6 new tests pass. `explorerGrowthApi` 30 still pass. Full frontend suite 12,013 passing with the **same** 2 failures and 6 suites as clean `origin/main`, both pre-existing failures confirmed red on `origin/main` directly. **Mutation-tested three ways**: restoring the original shape fails 5 URL tests and the ratchet; renaming the import so the ratchet scans nothing fails its control; misspelling `brand_id` fails 2.
  - Notes: frontend only, so **not live until the image builds and nginx rebuilds**. PR below.

## What Ali saw, and what was actually wrong

Ali, 2026-12-02: *"Maya's emails don't appear to be using the brain. Looks like it may have been
broken in the merge."* The instinct was right about a merge; the blast radius was different.

**The brain was never broken.** A read-only probe inside the production container called
`getBrainControl` for that exact brand and it returned the full payload, `brainPickMinHours = 72`.
The route exists in the deployed bundle and accepts `brand_id`. The deployed backend is current
(`3936824d1`, 0 behind `origin/main`).

**No HTTP request was ever made.** `mayaBrainApi.ts` was extracted from `explorerGrowthApi.ts` in
#4369 (merged 2026-11-23) and swapped that file's **local** `params()`, which returns
`Record<string, string>`, for the shared one in `./queryParams`, which returns a `?a=b` **string**.
The three call sites kept the object-shaped `{ params: params(...) }` form. Axios 1.13 does not
coerce: a non-empty string in that option throws `target must be an object` **before dispatch**. The
promise rejected, and `BrainTab`'s `.catch(() => setError(true))` rendered the error.

### Why it hid for 8 days

`params({ brand_id: undefined })` returns `''`, and an empty string is falsy, so axios ignores it.

- `/admin/explorer-growth` renders `<BrainTab />` with **no brand**. Worked throughout.
- `/admin/growth-journey?tab=brain` passes a brand. Threw every time.

Only the branded path was new, and only the Growth Journey merge produced a caller for it.

### The near miss worth recording

The first fix changed **all eleven** `params: params(` sites across both files. Eight of them are in
`explorerGrowthApi.ts` and are **correct**: that file declares its own object-returning `params()` at
line 477. Appending an object to a template literal yields `/path[object Object]`, so that change
would have broken eight working endpoints to fix three.

It was caught by running `explorerGrowthApi.test.ts` on clean main *before* committing: 30 tests
passed, which contradicted the theory. **A passing test that contradicts your diagnosis means the
diagnosis is wrong, not the test.** Reverted to three files.

## The guards, and what each is for

`mayaBrainApi.test.ts` pins the URL and asserts the call has **no second argument**, since the
regression is precisely a second argument. **Every case uses a brand**, because a test that only
omits the brand passes with the bug in place, which is how the original suite missed it.

`queryParamsUsage.test.ts` ratchets the actual confusion: two functions named `params` returning
different types, where each call shape is correct for one helper and broken for the other. It scans
only files importing from `./queryParams`, **skips comment lines** (its first run reported the comment
explaining the fix as the sole offender), and carries a control asserting the scan matched at least
one file, so it cannot quietly scan nothing and pass.

## Also recorded: another session's stash

Checking whether the 2 suite failures pre-existed meant visiting clean `origin/main`, and a reflexive
`git stash` / `git stash pop` pair **popped stash@{0}, which belongs to another session** ("RECOVERED
agentDetailV2 work"). It conflicted, so the entry was kept and nothing was lost; the four conflicted
files were restored from HEAD and all 15 stash entries verified intact afterwards.

The lesson is the one already written down: `git stash` is shared across worktrees, so a bare `pop`
takes whatever is on top. Comparing against another commit should use a second worktree or
`git show <ref>:<path>`, never a stash round trip.

## Not done here

- **Production is unverified.** This is frontend, so the tab stays broken until the image builds and
  nginx rebuilds. Merged is not deployed.
- The two pre-existing red suites on main (`publicNextOpenHouseJs`, `governmentHeaderParity`) are
  untouched and still red. Not this change's.
- Maya's **send path** was never affected: `loadBrainRules` works and the 72-hour cadence is in force.
  Only the tab that reads the rules was broken.

## The local frontend typecheck is not the CI gate, and it fails SILENTLY

CI caught a real error in the new test fixture that the local run had reported clean:

```
src/services/__tests__/mayaBrainApi.test.ts(19,7): error TS2741:
Property 'openHouseHold' is missing ... but required in type 'MayaBrainRules'
```

`MayaBrainRules.openHouseHold` is typed as the literal `true` and is **required**, so the
fixture would not compile. Fixed by adding it.

**Why the local run hid it, which is the part worth keeping.** `frontend/package.json`
declares `typescript: ^5.7.3`, but `frontend/node_modules` does not exist on this machine -
dependencies hoist to the repo root, and the root carries **TypeScript 4.9.5**. So
`npx tsc --noEmit` inside `frontend/` runs the 4.9 compiler, which cannot parse the TS 5.0
`const` type parameters in `@types/d3-dispatch`, and **tsc skips every semantic diagnostic
when syntactic ones exist**. The output is nine tidy parse errors in a `node_modules` file,
exit 2, and not one word about the project's own code. It looks like unrelated dependency
noise. It is a compiler that never typechecked anything.

CI runs `npm install` inside `frontend/` first, so it gets TS 5.7 and reaches semantics.

**How to actually run this gate locally** without `npm install` in a worktree (which prunes
the main `node_modules`):

```bash
cd frontend && NODE_OPTIONS=--max-old-space-size=6144 \
  npx --yes -p typescript@5.7.3 tsc --noEmit
```

That writes only to the npx cache. It leaves one error that is **not** a code break:
`@twilio/voice-sdk` is declared at an exact version in `frontend/package.json` and simply
absent from the hoisted root, so CI installs it and never sees this. Confirmed by CI itself,
where the TS2741 was the only failure.

**Mutation-tested two ways** rather than trusted: `brainPickMinHours: 72` -> `"seventy-two"`
produced TS2322 on the right line, proving the invocation reads the file; removing
`openHouseHold` again reproduced CI's TS2741 verbatim, proving the fix is what cleared it.
