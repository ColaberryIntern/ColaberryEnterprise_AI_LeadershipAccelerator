# CC-20261109-k2w7 — Nurture audience: exclude e2e test fixtures, and log the gate's allow decision

- Date: 2026-12-02
- Session: CC-20261109-k2w7
- PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4651
- Basecamp: RND-14 https://app.basecamp.com/3945211/buckets/7463955/todos/10569951853
- Correction posted on RND-13: https://app.basecamp.com/3945211/buckets/7463955/todos/10569627993

## What changed

Two fixes, both found while verifying claims that had already been reported to Ali.

1. **`nurtureAudience.ts` gained a `synthetic` exclusion.** The e2e suite signs up real
   `free_signup` leads in production, so 56 of the 1,321 Explorer profiles are test fixtures.
   This audience rule had no check for them and its own volume report counted them as
   contactable. `isSyntheticEmail` is a required, caller-supplied field rather than an import,
   because the module deliberately imports nothing; `previewMayaNurture` resolves it with the
   shared `isSyntheticContactEmail`, and a test asserts against that same helper so the rule and
   every other roster in the repo cannot drift apart.

2. **`renderDecisionDraft.ts` now logs which validator issues the brain shelf allowed.**
   `messageValidatorService.ts:178` warns with its raw issue list before the allow-filter at
   `renderDecisionDraft.ts:592` runs, so a legitimately permitted issue left a complaint in the
   log beside a row correctly recording `issues: []`.

## Verification

- `tsc --noEmit` clean. **A planted `const x: number = "string"` produced TS2322 at the edited
  file and exit 2**, proving the typecheck reads it. (A first control attempt appeared to fail
  only because the grep pattern looked for the variable name, which TS2322 does not print.)
- `jest.ci.config.ts --ci`: **5 suites / 98 tests pass** — `nurtureAudience`, `explorerBrainPick`,
  `explorerBrainPickDraft`, `syntheticExplorerExclusion`, `explorerContactability`.
- The 5 new assertions were confirmed present **by name** in `--verbose` output, not inferred
  from the total.
- **Mutation-tested after committing:** deleting the `synthetic` rule line failed 4 tests.
  Restored and confirmed byte-clean against the commit.
- Production evidence is read-only `SELECT`s, each paired with a control.

## The measurement that reframed the work

| population | decisions | selected |
|---|---|---|
| fixtures | 112 | `WAIT` 112 of 112, **zero** scheduled emails |
| people | 3,112 | `SEND_EMAIL` 2,257 / `WAIT` 494 / `RECOMMEND_LESSON` 361 |

The people column is the control: the query would have shown a fixture send if one existed.
None does. So the Governor's synthetic guard **is** working in production, and no fixture has
been emailed by this path. The gap was in `nurtureAudience` only.

## Corrections recorded against earlier reporting in this session

Three of the four risks reported to Ali on 2 Dec did not survive verification:

- **"An unapproved link passed while `quality_gate` recorded clean" — wrong.** The flagged
  `hire.refactored.ai` URL was the one entry on that draft's `builder_spotlight`
  `allowed_links`, and it was the only draft of six whose body used it. `allowBrainLinks` drops
  an `Unknown URL found` issue *only* when the URL is allowed, so `issues: []` could only have
  been reached by the link being permitted. The gate was right.
- **"The date check does not read the brain block" — wrong reason, right conclusion.**
  `allowBrainDates` does read it and worked; "December 4" came from the `live_event` block.
- **"Test accounts would receive real email" — wrong for the live path.** See the table above.
  It was true only of `previewMayaNurture`, a report script with no sender.

The one risk that stands: **no brand has published a voice.** `brand_governance_rules` is empty,
so every brand resolves at `rules_version: 0` and Maya writes in her default register.

## Notes

- `nurtureAudience`'s only consumer is `previewMayaNurture.ts`, a report script. **Nothing sends
  from it.** The 808-people / ~269-a-day figures quoted on 2 Dec are a projection from that
  preview, not a queue about to fire.
- 12 `sent` emails exist to fixture addresses from some other path (the Explorer decision side
  shows `scheduled_email_id IS NULL` for every fixture). Not chased here.
- No flag was set, no programme activated, nothing sent. Maya's `sendEmail` remains at `review`.
