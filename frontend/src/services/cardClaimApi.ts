import portalApi from '../utils/portalApi';

/**
 * SC8.4: joins a card visit to the signed-in account (backend SC8.3 POST /api/portal/org/claim-card-session,
 * controllers/cardSessionClaimController.ts). The card's sign-in email lands on /portal/client/card/<visit id>
 * (a path segment: the sign-in redirect accepts no query string), and CardClaimPage calls this once.
 * 200 { claimed: true } also when the visit is already this account's, so a second call is harmless.
 */
export async function claimCardSession(sessionId: string): Promise<void> {
  await portalApi.post('/api/portal/org/claim-card-session', { session_id: sessionId });
}

/** Where the person goes after the claim: the client site (/portal/client redirects there too). */
export const CLAIM_CONTINUE_PATH = '/ai-project';

export type ClaimOutcome = 'continue' | 'other_email' | 'other_account' | 'retry';

/**
 * What a claim answer means for the page (pure, tested). 200 and 404 continue: 404 is an unknown visit or the
 * Connect switch off, and neither should hold the person on this page. 401 is handled by portalApi (back to
 * sign-in with this page as next). 403 and 409 explain; anything else (a 500, or 0: no answer at all) offers a retry.
 */
export function claimOutcome(status: number): ClaimOutcome {
  if (status === 200 || status === 404) return 'continue';
  if (status === 403) return 'other_email';
  if (status === 409) return 'other_account';
  return 'retry';
}

export const CLAIM_MESSAGES: Record<Exclude<ClaimOutcome, 'continue'>, string> = {
  other_email: 'You are signed in, but this card visit was started with a different email address, so it stays separate.',
  other_account: 'This card visit is already joined to another account.',
  retry: 'We could not link your card visit just now.',
};
