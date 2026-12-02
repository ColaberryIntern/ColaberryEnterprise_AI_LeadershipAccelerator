# CC-20261109-k2w7 - Maya writes under Colaberry Training, not Colaberry Enterprise AI

**Date:** 2026-12-02
**Session:** CC-20261109-k2w7
**Branch:** `workstream/maya-brand-voice` (off `origin/main`, worktree `C:/dev/wt-orient-tue`)

## What Ali asked for

> "Maya is Colaberry training so she should be in that brand. Explorer Growth will be built
> for each brand. Each brand will have it's own brain, goals, etc...I approve this - Let's
> move fwd"

## The defect, stated narrowly

Explorer Growth's nightly draft render built Maya's identity from a module constant:

```ts
// runDraftRender.ts, liveDeps()
resolveBrandVoice: async () => DEFAULT_BRAND_VOICE,
```

`DEFAULT_BRAND_VOICE.name` is `'Colaberry Enterprise AI Division'`. Every Explorer in the
system belongs to `colaberry-training` ("Colaberry Training"), which is a **different brand**.
`renderDecisionDraft` persists that voice onto the draft row, so the audit trail of every
message Maya has written for Explorer names a brand the message was never written for.

`renderDecisionDraft` itself called that line **the Phase 4 seam** and said that when Phase 4
gave a learner a brand, only this line would change, to read the brand's published `voice`
through `getCurrentRules`. Its stated premise - that Explorer has no brand to resolve by -
stopped being true when `explorerIdentity` landed. This closes the seam exactly as specified.

### What I first got wrong, and the corrected reading

My initial read was that Maya currently *writes* as "Colaberry Enterprise AI Division". Tracing
`buildSystemPrompt` showed she does not. For `persona === 'maya_explorer'` with no event
context it returns **early** on `campaignPrompt || defaultPersona` plus `voiceBlock`, and at
`rulesVersion: 0` the voice block is omitted entirely. The brand name only appears in
`defaultPersona` and the generic email instructions, neither of which that branch reaches.

So the defect is narrower than it first looked, and it is stated that way in the code:
**the wrong brand was persisted on the record, and the brand's published voice was ignored.**
The generated copy did not change.

## What changed

| File | Change |
|---|---|
| `backend/src/services/explorerIdentity.ts` | `ExplorerBrandContext` gains `brandName`, taken from the same `resolveBrandBySlug` row and the same cache as the two ids, so the name cannot drift from the id it describes. Empty name falls back to the slug, never to `''`. |
| `backend/src/services/explorerGrowth/explorerBrandVoice.ts` | **NEW.** Resolves Explorer's `BrandVoice` from the brand: name from the identity, `tone`/`guidance`/`version` from `getCurrentRules(brandId)`. Never throws. |
| `backend/src/services/explorerGrowth/drafts/runDraftRender.ts` | `liveDeps().resolveBrandVoice` now points at `resolveExplorerBrandVoice`. `DEFAULT_BRAND_VOICE` is no longer imported as a value. |
| `backend/src/services/explorerGrowth/__tests__/explorerBrandVoice.test.ts` | **NEW.** 15 tests, 6 groups. |

## Why nothing Ali reads changes today, said plainly

Measured on production 2026-12-02: `brand_governance_rules` holds **0 rows**. No brand has ever
published a rule set, so `getCurrentRules` returns version 0 for Colaberry Training as for
everyone else. At version 0 there is no tone and no guidance, and the `maya_explorer` branch
never interpolates the brand name.

The test suite **proves** that rather than asserting it: it builds the real prompt both ways
and compares the bytes.

```
it('produces exactly the same prompt as the constant it replaced')  -> after === before
```

This is the wiring, and it is inert until somebody publishes a voice for the brand. What it
fixes now is the persisted record. What it enables is that the day Colaberry Training publishes
a tone, Maya reads it with no further code change.

**Version 0 is reported, never laundered.** `published: rulesVersion > 0` is computed from it
downstream. Substituting 1, or treating an empty rule set as published, would repeat the
failure logged against `resolveContentPageAccess`, which once marked all 153 Explorers
CONVERTED by reading absent state as consent. A test pins this.

## Verification

| Gate | Result |
|---|---|
| Brand-voice unit tests | 15/15 pass |
| Related suites (explorerGrowth + openHouseBrain + aiMessageService + textEncoding) | 86 suites / 1,661 tests pass |
| Backend typecheck | **clean**, exit 0, zero diagnostics, at `--max-old-space-size=8192` |
| Backend typecheck control | planted `const __control: number = "not a number"` in `explorerBrandVoice.ts`; tsc reported `TS2322` at that line. Reverted, `grep -c __control` = 0 |
| Test-file typecheck ratchet | exit 0, **399 errors across 140 files, baseline matched exactly in both directions**. The new test file is absent from the baseline and added no errors |
| Full backend suite (`jest.ci.config.ts --ci`) | **3,624 suites / 58,367 tests pass.** 5 suites fail, all pre-existing and Windows-local (below) |

### The 5 failing suites are pre-existing and Windows-only, proven rather than assumed

`mountLearnerPortalRoutes`, `generateReeseBehaviourInventory`, `generateReeseToolInventory`,
`morningFiveScheduleDoc`, `releaseDocumentCurrency`.

Two independent proofs, because "they look unrelated" is not a proof:

1. **Reverted all four of my files to clean `origin/main` and reran exactly those five.** Same
   5 suites, same 5 test names, 5 failed / 54 passed. Files were restored afterwards and
   checksummed byte-identical against pre-revert copies.
2. **CI is green on this exact commit.** `HEAD == origin/main == a3ac0af9f` (`rev-list --count`
   is 0 in both directions, so this is not the stale-base case), and the `unit-tests` job runs
   the identical `npx jest -c jest.ci.config.ts --ci`.

**Cause, confirmed from the diff rather than guessed.** The byte-identical-render failures
differ on 112 lines, every one of them a blank line, `""` against `"\r"`. Git checks the
committed `.md` out with CRLF on Windows; the generator emits LF. `releaseDocumentCurrency`
is a different mechanism: its own name says "wherever the object is present", so it is lenient
under CI's shallow `actions/checkout` (fetch-depth 1, object absent) and strict in a full local
clone. Locally strict, it reports that `PACKET_HEAD_SHA` is not an ancestor of `HEAD`.

That last one is a real doc-currency observation that CI structurally cannot see. **Logged, not
fixed here** - it is outside this change's scope (CLAUDE.md Scope Lock).

### The 4 GB OOM, recorded because it wastes an hour otherwise

`npx tsc --noEmit` in `backend` dies at the Node default heap:

```
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory
exit 134
```

That is a heap limit reached at ~66s, not a type error. CI sets `NODE_OPTIONS` to 6144 for
Backend typecheck and 8192 for Test-file typecheck. Run it locally as
`node --max-old-space-size=8192 ./node_modules/typescript/lib/tsc.js --noEmit`.

### Mutation tests, each confirmed present before the run

| Mutation | Caught by |
|---|---|
| Revert `liveDeps` to `async () => DEFAULT_BRAND_VOICE` | 2 source-scan tests fail |
| Launder `Number(rules?.version) \|\| 0` to `\|\| 1` | the version-0 test fails |
| Replace the `DEFAULT_BRAND_VOICE` fallback with an invented identity | the degradation test fails |

The source-scan group carries its own control (`expect(source).toContain('export function
liveDeps()')`) so a bad path cannot read as a clean pass on every assertion under it.

## Scope held

- No `explorer_*` table renamed, altered, copied or migrated (AD-1).
- No flag set. No journey programme activated. Nothing sends, and nothing new became sendable.
- No production write. Production reads were SELECTs only.
- `/admin/explorer-growth` untouched.

## Open, flagged not decided

1. Whether `ai_fact` and `build_prompt` get content or come out of the brain's rotation.
   Production holds **0 `maya_brain_items` rows**, so two of the five default shelves can never
   fire today.
2. Whether the Explorer nurture programme keeps #4630's 20-email / 60-day exit or runs unbounded
   at the live journey's 72-hour cadence.
3. No Basecamp ticket exists for this change yet. CLAUDE.md requires one per piece of work.
