# T209 - the Explorer tag that was never applied to a contact we already had

**Session:** CC-20261109-k2w7
**Date:** 2026-11-29
**Branch:** `workstream/explorer-tag-on-matched-contact`

## What this is

A defect found because a colleague's production data contradicted something we told her in
writing, and she was right.

On 2026-11-24 we told Kes that every Explorer sign-up gets `ai-explorer` in the create request,
and that a space-separated tag was "not constructible by our code". She came back on 11-25 with
counts from the GHL side: of 39 contacts created through our sign-up path since 11-23,
**12 carried the tag, 20 carried only the spaced form, and 7 carried neither**.

Both halves of what we told her were wrong. One was wrong about the outcome, the other about
the reason.

## The defect

`syncLeadToGhl` has an early return for a lead that already carries a `ghl_contact_id`:

```
if (lead.ghl_contact_id && !isTestMode && !force) {
  ... apply interest group ...
  for (const tag of provenanceTagsFor(lead)) { ... }   // provenance only
  return { contactId: lead.ghl_contact_id, isTestMode };
}
```

`createTags`, which carries `EXPLORER_SIGNUP_TAGS`, is never referenced in that branch.
`tagsNeedingTheirOwnRequest` - the helper whose entire job is to apply classification tags to a
contact we MATCHED rather than created - sits at the bottom of the function, which this branch
returns before reaching.

**The helper's own docblock predicted this exactly:**

> The matched case is the one that matters. A returning person signing up for the free class
> already has a GoHighLevel contact, so the create branch never runs for them - and they are
> exactly who an outbound dialer is most likely to call again. **A version of this that only
> tagged new contacts would look correct in every test written about sign-ups and would quietly
> miss the highest-risk group.**

That is what happened, one level up from where the author was looking. The helper is correct. It
was unreachable.

**Scale:** 958 of 1,276 Explorer leads already carry a `ghl_contact_id` (measured 2026-11-27),
so this branch is the common case rather than the edge. The GHL link-repair work writes
`ghl_contact_id` onto leads, which *increases* how many sign-ups land here.

## Why no test caught it

Every test of the matched case called `tagsNeedingTheirOwnRequest` directly. There was no test
that went through `syncLeadToGhl` with an already-linked lead. So the suite was green and the
wiring was broken, which is the failure mode the docblock warned about, written by the same
hand that wrote the warning.

`explorerSignupTagOnLinkedContact.test.ts` is that missing test. Reverting the one-line fix
makes it fail; that was checked rather than assumed.

## The fix

One line. `provenanceTagsFor(lead)` becomes
`tagsNeedingTheirOwnRequest(provenanceTagsFor(lead), createTags, false)`.

`false` because a lead carrying a `ghl_contact_id` is by definition a matched contact that never
saw a create payload. No new code was added to `ghlService.ts`, which at 626 lines is over
CLAUDE.md's 500-line hard ceiling; the fix is a change of call rather than an addition, so the
split-before-adding rule is not triggered.

## The false claim, and what replaced it

`explorerSignupTag.ts` stated:

> `ghlProvenanceTags.clean()` maps every character outside [a-z0-9._-] to a hyphen, so a two-word
> tag with a space is not constructible by this codebase.

**That is false.** `clean()` is private to `ghlProvenanceTags` and runs ONLY inside
`provenanceTagsFor`. It never touches the constant, the `createTags` argument, the create
payload, or `addContactTag` - all of which transmit whatever they are handed.
`unsubscribeEnforcementService` relies on exactly that to send an uppercase `'DND'`.

So the hyphen held because the literal had no space in it, which is a property of one value and
not an invariant. I repeated that false reason to Kes on 11-24 as grounds for trusting it.

It is now true: the literal goes through `sanitizeTag` at definition. That function is
deliberately NOT `clean()` exported - provenance tags may legitimately normalise to null and be
dropped, while a classification tag this module owns must never silently become nothing, so this
one throws. The guarantee is scoped to the tag this module owns and is not a claim about every
string a caller might pass.

## Verification

**Tests:** 23 across the two tag suites; 402 across 25 suites for the whole GHL and sign-up-door
surface, no regressions.

**Mutation tested:**

| Mutation | Cells killed |
|---|---|
| revert to `provenanceTagsFor(lead)` alone | 2 |
| pass `createTags` but claim `contactWasJustCreated: true` | 2 |

Both killed the same two cells, which is honest to report: they are behaviourally equivalent
mutations, each removing the tag, so this is one property pinned twice rather than two
independent properties. What it establishes is the thing that matters - reverting the fix fails
the new tests, where before this change no test moved at all.

One test initially passed for the wrong reason: `expect(() => sanitizeTag('   ')).toThrow()`
passed while the import was missing, because calling `undefined` throws. Caught by noticing that
three sibling tests failed and that one did not.

**Backend typecheck:** clean, proven by planting a control error first.

## What this does NOT do

**It does not fix the back catalogue.** The forward fix applies the tag on a lead's NEXT sync.
Nothing re-syncs the already-linked contacts on its own, so every Explorer contact linked before
this ships stays untagged until something triggers a sync for it. Re-running the sync across the
Explorer pool would tag them, and GHL tags are idempotent so it is safe to repeat - but it is a
production write across roughly 958 leads and therefore Ali's call, not a tidy-up to perform
unasked.

**It does not touch the two paths that create a contact with no tags at all:**
`ghlMirrorService.resolveGhlContactId` (and `ghl_mirror_enabled` is true in production, set
2026-11-18) and `externalLeadIngestService` behind `POST /api/v1/leads` from
training.colaberry.com. Both are separate decisions about whether those doors should classify at
all, and the training-site half lives in a different repo.

**It does not explain the spaced tag.** No code here builds one; the only spaced occurrences in
the tree are English prose in comments. Cora's recap engine runs the nightly GHL tagging and is
neither in this repo nor on this box, and Rose also tags by hand. That remains unproven and
should not be asserted to Kes as fact.
