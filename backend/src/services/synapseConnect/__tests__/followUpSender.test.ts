import { followUpEventId, planSend, sendApprovedFollowUp, sendErrorClass, SEND_STALE_MINUTES } from '../followUpSender';
import { BASE_URL, memoryReviewStore, NOW, preparedReview, REVIEW_ID } from './memoryReviewStore';
import type { StoredCard, StoredReview } from '../reviewCard';

/** SC6.4 unit tier: the send plan and the outcome classes. The claim races and the ledger are proved in followUpSender.integration. */
const ready = (over: Partial<StoredCard> = {}): StoredReview & { card: StoredCard } => {
  const r = preparedReview() as StoredReview & { card: StoredCard };
  Object.assign(r.card, over);
  return r;
};

describe('planSend', () => {
  it('ok for an approvable card, already for an approved one', () => {
    expect(planSend(ready(), 1, BASE_URL, NOW)).toEqual({ kind: 'ok' });
    expect(planSend(ready({ approved_revision: 1 }), 1, BASE_URL, NOW)).toEqual({ kind: 'already' });
  });

  it('refuses a card with no usable address', () => {
    for (const email of [null, '', 'not-an-address']) {
      const r = ready();
      r.email = email;
      expect(planSend(r, 1, BASE_URL, NOW)).toEqual({ kind: 'no_email' });
    }
  });

  it('refuses a return figure the draft check does not catch ("per cent" in words)', () => {
    const r = ready();
    r.card.body = r.card.body.replace('your team.', 'your team, per cent of it at least.');
    expect(planSend(r, 1, BASE_URL, NOW)).toEqual({ kind: 'problems', problems: ['a return figure (the email states no results)'] });
  });

  it('passes the approval refusals through: sent, sending, stale, expired, not ready', () => {
    expect(planSend(ready({ sent_at: NOW }), 1, BASE_URL, NOW).kind).toBe('sent');
    expect(planSend(ready({ send_claim: 'x' }), 1, BASE_URL, NOW).kind).toBe('sending');
    // An interrupted send's stale claim does not block the retry: it is on the approved revision, so the plan is 'already'.
    expect(planSend(ready({ send_claim: 'x', send_claim_stale: true, approved_revision: 1 }), 1, BASE_URL, NOW).kind).toBe('already');
    expect(planSend(ready(), 2, BASE_URL, NOW).kind).toBe('stale');
    expect(planSend(ready({ expires_at: new Date(NOW.getTime() - 1) }), 1, BASE_URL, NOW).kind).toBe('expired');
    const notReady = ready();
    notReady.status = 'preparing';
    expect(planSend(notReady, 1, BASE_URL, NOW).kind).toBe('not_ready');
  });
});

describe('sendErrorClass and the event id', () => {
  it('maps each non-send to a stable short class', () => {
    expect(sendErrorClass({ outcome: 'failed', idempotencyKey: 'k', errorClass: 'RateLimitError', error: 'e' })).toBe('RateLimitError');
    expect(sendErrorClass({ outcome: 'failed', idempotencyKey: 'k', errorClass: '', error: 'e' })).toBe('SendFailed');
    expect(sendErrorClass({ outcome: 'skipped', reason: 'kill_switch_active' })).toBe('SendStopped');
    expect(sendErrorClass({ outcome: 'skipped', reason: 'in_flight' })).toBe('InFlight');
    expect(sendErrorClass({ outcome: 'skipped', reason: 'something_new' })).toBe('SendSkipped');
  });

  it('keys the email on the contact and the revision', () => {
    expect(followUpEventId(REVIEW_ID, 3)).toBe(`synapse-connect-followup-${REVIEW_ID}-r3`);
    expect(SEND_STALE_MINUTES).toBe(10);
  });
});

describe('sendApprovedFollowUp', () => {
  it('claims with the stale window, sends once, and settles the claim it took', async () => {
    const r = ready({ approved_revision: 1 });
    const mem = memoryReviewStore([r]);
    const claimSend = jest.spyOn(mem.store, 'claimSend');
    const send = jest.fn(async () => ({ outcome: 'sent' as const, idempotencyKey: 'k' }));
    expect(await sendApprovedFollowUp(r, 1, { store: mem.store, send, baseUrl: BASE_URL, newClaim: () => 'claim-1' })).toEqual({ kind: 'sent' });
    expect(claimSend).toHaveBeenCalledWith(REVIEW_ID, 1, 'claim-1', SEND_STALE_MINUTES, 'jordan@brightline.example');
    expect(mem.rows.get(REVIEW_ID)!.card).toMatchObject({ send_claim: null, send_error: null });
    expect(mem.rows.get(REVIEW_ID)!.status).toBe('sent');
  });

  it('a thrown error with no class of its own is SendFailed, and the claim is let go', async () => {
    const r = ready({ approved_revision: 1 });
    const mem = memoryReviewStore([r]);
    const send = jest.fn(async () => { throw new Error('boom'); });
    expect(await sendApprovedFollowUp(r, 1, { store: mem.store, send, baseUrl: BASE_URL })).toEqual({ kind: 'failed', errorClass: 'SendFailed' });
    expect(mem.rows.get(REVIEW_ID)!.card).toMatchObject({ send_claim: null, send_error: 'SendFailed', sent_at: null });
  });
});
