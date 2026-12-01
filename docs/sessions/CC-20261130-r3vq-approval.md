# CC-20261130-r3vq (approval fix) — scheduling needs a reviewer's decision

Kept in its own file so this PR does not conflict with #4587.

## Changes

- [x] Composer: a post cannot be scheduled without a reviewer's decision
  - Date: 2026-12-01
  - Session: CC-20261130-r3vq
  - What changed: closed three ways to skip approval. (1) `POST /api/admin/content/:id/transition`
    could set any legal status. `STATUS_OWNERS` now lists the 8 statuses with their own action
    (approved, scheduled, published and so on), and `transitionContentItem` refuses them with 409
    `StatusHasOwnAction`. (2) A post could be edited after a failed publish, then rescheduled with
    no new review. `publish_failed` now holds an approval, so that edit invalidates it and returns
    the post to draft. (3) Schedule and publish-now only checked the status. They now also need
    `human_approved` (409 `NotApproved`), and sending for approval clears it. No schema change.
  - Verification: reproduced first (13 of 16 new tests in `approvalRequired.test.ts` failed on the
    old code; the other 3 cover behavior that should not change). content, publishing, marketing and
    composer route jest: 79 suites, 1,703 tests pass. 7 of 7 deliberate breaks caught. `tsc` 5.9.3 on
    both tsconfigs reported a planted control error and no other errors in changed files (9 and 409
    elsewhere, in files not touched, so CI is the authority).
  - Notes: `contentWorkflow.test.ts` pinned `['approved', 'scheduled']` as the statuses holding an
    approval. It now includes `publish_failed`, and a new test requires this for every status that
    can move to `scheduled`. Posts already scheduled are not re-checked. A post approved by direct
    status change before this fix is refused, unless the flag is still set from an earlier approval;
    that case cannot be told apart by the flag alone. Nothing in the repo called the route for
    content, but external callers are unknown.
