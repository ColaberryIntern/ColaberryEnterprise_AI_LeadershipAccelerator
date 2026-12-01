/**
 * reviewedAccountRule: may this variant publish from the account connected right now?
 *
 * Pure, and shared by approval, scheduling and the confirmation sheet, so the sheet cannot
 * offer something the scheduler then refuses.
 *
 * An approval covers the account the post publishes from (spec 8.3). The account saved when
 * the post was sent for review is the only one that may go on a publishing job.
 *
 *   reviewed A, current A      -> ok
 *   reviewed A, current B      -> not reviewed
 *   reviewed none, current B   -> not reviewed for direct publishing. Fine for handoff, where
 *                                 a person posts and the job carries no account.
 *   current none               -> nothing to compare; a missing account is its own error
 */
export function isAccountUnreviewed(reviewedId: string | null, currentId: string | null, direct: boolean): boolean {
  if (!currentId || reviewedId === currentId) return false;
  return reviewedId !== null || direct;
}
