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

---

## Production change, same session: Colaberry Training brand voice v1 published

- Date: 2026-12-02 (published 2026-12-03 03:0x UTC)
- Approved by: Ali, in Claude Code, "Q1: A — publish as written"
- Mechanism: `publishRules(tenantId, brandId, { voice }, 'ali@colaberry.com', note)`
- Brand: Colaberry Training, `10ebfb01-dc51-450d-bbef-a2c10e42efa8`
- **Not** a code change. `brand_governance_rules` was empty; this is its first row.

Published through `resolveExplorerBrandContext()` rather than a hardcoded id, so the voice went
to exactly the brand `explorerBrandVoice.ts` reads. The script refused to proceed if the resolved
brand name was not `Colaberry Training`, and refused to clobber any existing version.

**Voice only.** Every other array in the rule set is empty: Ali approved a tone and guidance, and
populating `prohibitedClaims` or `requiredDisclosures` would have made `checkContentForBrand`
start enforcing rules he never saw.

### Two claims, verified separately

1. **The record changed.** Before/after on real rows: 6 drafts at `rules_version 0, published
   false` (23:09), 3 drafts at `rules_version 1, published true` (03:07). Read back through
   `resolveExplorerBrandVoice`, the function the draft render calls, not through the table just
   written. Control: an unpublished brand still reads version 0 with an empty tone.
2. **The prompt carries it.** A row recording v1 proves only that the *resolver* ran. So the real
   Explorer system prompt was built in production and measured: **3,309 chars with the voice
   against 1,167 without**, a 2,142 delta matching tone (178) + guidance (1,873) + heading. Tone
   and guidance both appear verbatim; the same call at version 0 contains no `BRAND VOICE` block;
   an impossible marker string was absent, so the check discriminates.

### The finding that matters: the voice is instruction, not enforcement

The three drafts rendered under v1 only partly follow it:

- all three end on an exclamation mark, which the guidance forbids;
- draft 3's subject is a colon-separated label, which the guidance forbids by name;
- "an inspiring story", "a great example of the potential you can unlock" is the padding and
  flattery the tone rules out.

This is not a plumbing failure, and that was checked before saying so. The repo already draws this
line: hard rules (banned words, the selling ban, unresolved facts, allowed links) are **screened**
and a draft breaking them is refused; the voice's style rules are not in that screen. The
objective ones ("no exclamation mark in the body", "no colon-label subject") are mechanical and
could be screened the same way. **Not done** — it changes what gets refused and is Ali's call.

### Scope held

No flag set, no programme activated, nothing sent to a learner. All four `journey_programs` remain
`status='draft'`, both execution flags unset, `sendEmail` still `review`, and
`maya_outbound_approvals` measured at 0 rows after the render. Three drafts rendered with a
model-spend cap of 3; `explorer_drafts_sent` in the last 12 hours measured at 0.

One sample email was sent to Ali only (`A1CD41005082`), carrying the three drafts verbatim.

---

## Follow-on, same session: the voice's two objective style rules are now enforced

- Date: 2026-12-03
- Approved by: Ali, "word", answering the offer to screen them
- On the same PR (#4651), deliberately: it was unapproved, it touches the same file, and a
  separate branch would have meant either a stacked PR or a guaranteed conflict.

Publishing the voice was not enough. It reaches the model verbatim, and the model still broke two
rules the guidance forbids **by name**. Those two are now screened; padding and flattery are not,
because no function can decide them.

### Repair vs refuse, decided by measurement

Measured over all 72 Explorer drafts in production, 2026-12-03:

| rule | drafts affected | decision |
|---|---|---|
| exclamation mark in body | **65 of 72 (90%)** | **repair** — refusing would be a pipeline outage |
| colon-label subject | **3 of 72 (4%)** | **refuse** — which side to keep is a judgement |

The repair stands on the same ground as the existing relative-link repair: exactly one compliant
form, no guessing. It is recorded in `auto_fixed`, because a repair nobody can see is
indistinguishable from the model having complied.

**Also measured: 2,157 of the 2,222 emails sent in the last 30 days contain an exclamation mark.**
That is why this lives in the Explorer-local `draftCopyGuards` and **not** in the shared
`screenMayaCopy` that campaign and countdown copy also pass. Putting it there would have been a
catastrophe, and the number is the reason rather than the instinct.

### Verification

- `tsc --noEmit` clean; **6 suites / 221 tests pass**; 18 tests added.
- The 5 render-level wiring tests confirmed present **by name** in `--verbose` output.
- **Three mutations, all caught**, run after committing:
  1. `repairExclamations` made a no-op → 6 tests failed.
  2. `voiceStyleIssues` always clean → 3 tests failed.
  3. **the renderer stops calling both guards** → 3 tests failed.
  Mutation 3 is the one that matters: this subsystem has shipped three guards that could not
  fire, so a unit test proving a function works is not proof the renderer uses it.
- Edge cases covered because they would make a naive implementation dangerous: an `!` inside a
  URL (tag interiors are never rewritten), a `!!!` run, nullish input, and a clock-time subject
  (`9:00 AM CT`) which must not be read as a label.

### It shipped on a SECOND PR, and the reason matters

This was written as "on the same PR (#4651), deliberately". That is no longer true, and the
correction is worth recording because the diagnosis was wrong for about half an hour.

**#4651 was merged and closed at 5:27 AM Central on 2026-12-03** (merge commit `e571bdebf`),
at `9d5264ab6`, the commit Ali approved. The style-rule commits were pushed to the branch
*after* that merge. A closed PR does not track new pushes, so those commits had no open PR,
and **GitHub therefore never ran CI on them**: `.github/workflows/ci.yml` triggers on
`pull_request` and on `push` to `main` only, so a workstream branch's CI depends entirely on
a PR event.

The symptom read as "PR head stuck at `9d5264ab6` while the branch is at `61dc83bc5`", and it
was diagnosed as a GitHub sync lag. A watcher was left polling for a sync that could never
happen, and an empty commit was pushed to nudge it. Both were wasted: the PR was not lagging,
it was finished. **The state field, not the head field, was the one carrying the answer.**
Querying `.merged` ended it in one call.

The style rules now sit on **PR #4658**, base current main (`6dd31a4b9`), 5 files,
306 insertions, 8 deletions, no conflicts. Opening it fired all 11 checks within seconds,
which is itself the proof of the diagnosis.

### Not verified

- **CI, at the time the lines above were first written.** They claimed the code was "green in
  CI". It was not: CI had never run on it. The only evidence then was local. That claim was
  wrong when written and is corrected here rather than quietly edited away.
- ~~**Production.** Not merged, not deployed, so no real render has exercised the guards.~~
  **Superseded on 2026-12-03. Production is now verified; see the section below.**

Local evidence that did stand: `tsc` clean with a planted `TS2322` control; 3 suites and 161
tests passing; three mutations all caught; secret scan, route-auth lint and explorer-copy lint
all passing; the test-file typecheck matching the frozen 399-error baseline in both directions.
The two frontend gates could not be run in this worktree, because it has no
`frontend/node_modules` and installing in a worktree prunes the main one. The change touches
zero frontend files.

---

## Production verification, 2026-12-03

Merged as `8bcbddc48` (PR #4658), deployed on `78408ad6f` through `scripts/deploy-prod.sh`.
Backend answered after 25s. The guards were read back out of the **running container's
`dist`**, not from the repo, with a control string returning 0.

The deploy took two attempts, and the first failure was the system working. Main advanced to
`78408ad6f` between the merge and the deploy, so the published image no longer matched the
tree and the script refused rather than shipping something unverified. It released the lock
and touched no containers. Waiting for the new image and re-running was the whole fix; the
`ALLOW_DETACHED_HEAD` escape hatch was deliberately not used.

### Both guards fired on real model output

A capped render over 2026-12-03 decisions: 20 attempted, 3 model calls, 2 drafted, 1 rejected,
0 failed.

| Draft | Outcome | Recorded where a reviewer sees it |
|---|---|---|
| "Your next lesson is MCP server" | drafted | `replaced 1 exclamation mark(s) with a period (brand voice v1)` |
| "Check out Quincy's success story" | drafted | same |
| "Next Step: Deep Dive on Software Development" | **rejected** | the colon-label refusal, verbatim, in `copy_issues` |

All three rendered at `brand_voice.rules_version = 1`. Zero exclamation marks remain in any of
the three bodies, against a baseline of **65 of 72** drafts carrying one. Across all 75 drafts
exactly 2 record an exclamation repair, and both are from this run, which is what a guard that
did not exist until today should look like.

### A false zero, and why the control did not catch it

The first check reported **0 drafts with an auto_fix** and read as a failure of the repair.
The query was wrong, not the code: `auto_fixed` is persisted at
`metadata.quality_gate.auto_fixed`, and the query read `metadata.auto_fixed`.

The control string did not save it, because **the control was aimed at the same wrong path**.
A control only discriminates when it is pointed somewhere the real data could actually be;
pointed at a path that holds nothing, it returns 0 for the true case and the false case alike
and silently agrees with the mistake. Resolved by reading the persistence code rather than
guessing the shape of the JSON.

### The allow-decision log also works in production

The run logged `[ExplorerDraft] 2 validator issue(s) ALLOWED by the builder_spotlight shelf`.
That is the second change from the same PR. It also **independently re-confirms the RND-13
withdrawal**: the `hire.refactored.ai` URL was allowed by the shelf, which is why the gate
correctly recorded clean. Production now says so on its own, without relying on the earlier
reasoning.

### Nothing sent

0 emails sent that day, `maya_outbound_approvals` 0 and unchanged, all four `journey_programs`
still `status='draft'`. No flag set, no programme activated. Before deploying, in-flight jobs
were checked: the newest row in a non-terminal status anywhere was 15 hours old and one was 121
days old, so the `running` rows are stale leftovers rather than live work. **Those stale rows
are a real hygiene problem (819 in `automated_report_runs`) and were not touched here.**

### Where it is visible

`/admin/growth-journey?tab=decisions`, then open a decision. `DecisionWhyModal` renders the
repair as "Auto-corrected before saving: ..." and marks a refused draft as refused.
