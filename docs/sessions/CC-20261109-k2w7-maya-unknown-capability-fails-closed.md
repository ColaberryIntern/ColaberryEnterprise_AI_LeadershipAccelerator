# CC-20261109-k2w7 — Maya: an undeclared capability resolves off, not live

- [x] Make `resolveMayaMode` fail closed for a capability with no declared default
  - Date: 2026-12-01
  - Session: CC-20261109-k2w7
  - What changed: `backend/src/services/maya/mayaPromotion.ts` types the default lookup as `PromotionState | undefined` and returns `off` with a new `unknown_capability` reason and a logged `ContractViolation` when it is undefined; new suite `backend/src/services/maya/__tests__/mayaPromotion.unknownCapability.test.ts` pins the guard and an inventory check.
  - Verification: **31 Maya suites, 605 tests pass.** Backend `tsc --noEmit` clean, and that clean run was **proved with a planted control error** (`TS2322`, exit 2). **Mutation-tested**: deleting the guard fails 3 tests with `Received: "live"`, reproducing the original bug exactly, with `git status --porcelain` empty after restore.
  - Notes: found by a control probe against production, not by a failing test. PR: https://github.com/ColaberryIntern/ColaberryEnterprise_AI_LeadershipAccelerator/pull/4608 · Basecamp RND-5: https://app.basecamp.com/3945211/buckets/7463955/todos/10564128795

## How it was found, which is the part worth keeping

Not by reading the code. By a **control** on a verification probe.

Ali authorized moving Maya's `sendEmail` into `review` mode. Rather than trust the compiled defaults, the verification asked the running production code what each capability resolved to. The probe included one deliberately fake capability name, on the principle that a probe which cannot fail proves nothing. That control answered:

```
zzzNotARealCapability -> live / default_live
```

The control was there to prove the probe discriminated. It found a defect instead.

## The mechanism

```ts
const state: PromotionState = stored?.state ?? DEFAULT_STATES[cap];
if (state === 'shadow') return answer('shadow', 'not_promoted');
if (state === 'review') return answer('review', stored ? 'promoted' : 'default_review');
// ... M29 gate, which an unknown name is not subject to ...
return answer('live', stored ? 'promoted' : 'default_live');
```

`DEFAULT_STATES` is keyed by `PromotableCapability`; the parameter is the wider `MayaToolCapability`. TypeScript types the lookup as `PromotionState` and hands back `undefined` at runtime for any name not in the table. `undefined` matches neither branch, **reaches the `live` return**, and skips the M29 gate on the way, because an unknown name is not an M29 capability.

So the annotation was a runtime lie, and the type system could not catch it: the index signature promises a value for every key of a narrower union than the one callers may pass.

This is the exact inverse of the module's own stated criterion, quoted from its docblock: *"EVERY CAPABILITY IS OFF UNTIL SOMEBODY TURNS IT ON"*, and *"no deploy can promote anything"*.

## Latent, and that was measured rather than assumed

All 16 real capabilities were enumerated through `resolveAllMayaModes` in production. Every one has an explicit entry, and the 8 resolving `live` are the documented ones that reach nobody outside the product, plus the DM reply Ali made live on 2026-11-09. **Nothing was wrongly live.**

The trigger needed no deploy and no flag. Adding a capability to the union and forgetting its `DEFAULT_STATES` entry was enough, and it would have shipped `live` rather than `shadow`, silently. That is what moved this from "a curiosity about a fake string" to a fix worth making.

## `off` rather than `shadow`

The cheap fix is `?? 'shadow'`. It was not taken.

`shadow` still invokes the handler and records what it would have done, which asserts we know what the capability **is**. For a name nobody declared, we do not. `off` plus a logged `ContractViolation` says the true thing and gives somebody a reason to act, where silent containment would just make the capability quietly do nothing forever.

## The suite pins both halves, deliberately

1. **The guard:** an undeclared name resolves `off / unknown_capability`, logs, and cannot be rescued by a hand-written `system_settings` row (`parseRecord` already drops unknown keys, and that is asserted rather than assumed).
2. **The inventory:** every member of `ALL_MAYA_CAPABILITIES` is either refused by name or has a `DEFAULT_STATES` entry, so the guard is never reached by real code.

Either alone is weak. A guard with no inventory check lets a real capability silently become `off`; an inventory check with no guard returns to `live` the moment someone widens the union and nothing else.

One detail that matters: **the suite's M29 stub is deliberately `enabled: true`.** With it disabled, a regressed guard would answer `shadow` for the wrong reason and the test would pass while the bug was back.

## Not done here

- **Merge is Ali's click.** Branch `workstream/maya-unknown-capability-fails-closed`.
- This is backend-only, so nothing is live until the image builds and the backend is redeployed.
- Unrelated and still open: the "for Colaberry Training brand" scope is **unenforced**, because `growth_journey_execution_controls` holds 0 rows and `explorer_journey_profiles` has no brand column. That needs an AD-1 decision, not a PR.
