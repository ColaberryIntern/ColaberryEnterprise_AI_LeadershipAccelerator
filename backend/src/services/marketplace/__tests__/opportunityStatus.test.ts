import {
  OPPORTUNITY_STATUSES, TRANSITIONS, PERSON_ONLY, IllegalTransitionError, checkTransition, isStatus, actorLabel,
  type Actor, type OpportunityStatus,
} from '../opportunityStatus';

/** MK1.2 status machine (spec 2.1). Every allowed edge passes, every other edge is refused, and the system never submits. */
const person: Actor = { kind: 'person', email: 'approver@example.com' };
const system: Actor = { kind: 'system', name: 'scorer' };

const allowed: Array<[OpportunityStatus, OpportunityStatus]> = OPPORTUNITY_STATUSES.flatMap((f) => TRANSITIONS[f].map((t) => [f, t] as [OpportunityStatus, OpportunityStatus]));
const forbidden: Array<[OpportunityStatus, OpportunityStatus]> = OPPORTUNITY_STATUSES.flatMap((f) =>
  OPPORTUNITY_STATUSES.filter((t) => t !== f && !TRANSITIONS[f].includes(t)).map((t) => [f, t] as [OpportunityStatus, OpportunityStatus]));

describe('opportunityStatus', () => {
  it('has the spec edges exactly (a change here must be deliberate)', () => {
    expect(TRANSITIONS).toEqual({
      new: ['scored', 'rejected', 'expired'], scored: ['opened', 'rejected', 'expired'], rejected: ['opened', 'expired'],
      opened: ['drafting', 'submitted', 'lost', 'expired'], drafting: ['draft_ready', 'opened'],
      draft_ready: ['drafting', 'submitted', 'lost', 'expired'], submitted: ['interview', 'won', 'lost', 'expired'],
      interview: ['won', 'lost', 'expired'], won: ['building', 'delivered'], building: ['delivered'],
      lost: [], expired: [], delivered: [],
    });
  });

  it.each(allowed)('a person may move %s -> %s', (f, t) => {
    expect(checkTransition(f, t, person)).toEqual({ same: false });
  });

  it.each(allowed.filter(([, t]) => !PERSON_ONLY.has(t)))('a system job may move %s -> %s', (f, t) => {
    expect(checkTransition(f, t, system)).toEqual({ same: false });
  });

  it.each(allowed.filter(([, t]) => PERSON_ONLY.has(t)))('a system job may NOT move %s -> %s (person only)', (f, t) => {
    expect(() => checkTransition(f, t, system)).toThrow(IllegalTransitionError);
  });

  it('the system can never submit, from any status', () => {
    for (const f of OPPORTUNITY_STATUSES) {
      if (f === 'submitted') continue;
      expect(() => checkTransition(f, 'submitted', system)).toThrow(/only a person|not allowed/);
    }
  });

  it.each(forbidden)('nobody may move %s -> %s', (f, t) => {
    expect(() => checkTransition(f, t, person)).toThrow(IllegalTransitionError);
  });

  it('scored -> submitted is refused (submitting requires opening first)', () => {
    expect(() => checkTransition('scored', 'submitted', person)).toThrow('not allowed');
  });

  it('terminal states have no exits', () => {
    for (const t of ['lost', 'expired', 'delivered'] as const) expect(TRANSITIONS[t]).toEqual([]);
  });

  it('same status is a no-op, not an error (retry safe)', () => {
    expect(checkTransition('opened', 'opened', person)).toEqual({ same: true });
    expect(checkTransition('lost', 'lost', system)).toEqual({ same: true });
  });

  it.each(['', 'not-an-email', 'a b@c', undefined as unknown as string])('a person without a valid email (%p) is refused', (email) => {
    expect(() => checkTransition('scored', 'opened', { kind: 'person', email })).toThrow('needs an email');
  });

  it('unknown statuses are refused on either side', () => {
    expect(() => checkTransition('bogus', 'scored', person)).toThrow('current status is unknown');
    expect(() => checkTransition('new', 'bogus', person)).toThrow('requested status is unknown');
  });

  it('isStatus and actorLabel', () => {
    expect(isStatus('draft_ready')).toBe(true);
    expect(isStatus('DRAFT_READY')).toBe(false);
    expect(isStatus(3)).toBe(false);
    expect(actorLabel(person)).toBe('approver@example.com');
    expect(actorLabel(system)).toBe('scorer');
  });
});
